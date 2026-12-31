import { createHash } from 'node:crypto'
import type { BatchOut, GoalExamining, GoalHistory, HandAnswer } from '@omne-harness/goal'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  sourceRequestIdentities,
  type SessionId,
  type SessionOperationId,
  type SessionPlace,
  type WorkStanding,
} from '@omne-harness/session-contract'
import { createExaminerPlaces, MOVED } from './examiner-places.ts'
import { reminderInput } from './inputs.ts'
import type { ExaminerCalls, SessionCalls } from './ports.ts'
import { encodePosition } from '@omne-harness/session-reading'
import { GOAL_SOURCES } from './sources.ts'

const FAMILY = 'goal-session/1'
const UNAVAILABLE = { kind: 'unavailable' } as const
/** An examining session is used again for the next batch of its goal within this long of the last one: its prompt cache is still warm. */
export const EXAMINER_REUSE_MS = 15 * 60_000

const operation = (what: string, parts: readonly string[]) =>
  `sop_${createHash('sha256')
    .update(JSON.stringify([`${FAMILY}:${what}`, ...parts]))
    .digest('hex')}` as SessionOperationId

function requestOf(tenant: TenantId, batch: Pick<BatchOut, 'session' | 'request'>) {
  const request = `${batch.session}/${batch.request}`
  return { tenant, source: GOAL_SOURCES.examine, request }
}

type At = Readonly<{ tenant: TenantId; session: SessionId }>
type Standing = 'gone' | 'quiet' | Readonly<{ run: string | null; initial: readonly string[] }>
/** Where an examining session stands. `quiet`: no run going, no input waiting, no call in the background, so nothing more comes of it. */
export function examinerStanding(at: WorkStanding): Standing {
  if (at.kind !== 'work' || at.stands === 'archived' || at.stands === 'frozen') return 'gone'
  if (at.stands === 'quiet') return 'quiet'
  const { run } = at.work
  return run.kind === 'active' ? { run: run.run, initial: run.initial } : { run: null, initial: [] }
}

const lastFailed = (at: WorkStanding): boolean =>
  at.kind === 'work' && at.work.run.kind === 'terminal' && at.work.run.terminal.outcome === 'failed'

/** How often, and how many times, a session to be archived is looked at while its round is still going. */
export const CLOSE_WAIT_MS = 2_000
export const CLOSE_LOOKS = 60

export type ExaminerOptions = Readonly<{
  now(): number
  wait(ms: number): Promise<void>
  limitMs(tenant: string): Promise<number | null>
  /** The tool calls of a session from a moment of its history on: the calls an examination can cite are read through it. */
  history: Pick<GoalHistory, 'calls'>
  reuseMs?: number
}>
export type SessionExamining = GoalExamining & Readonly<{ idle(): Promise<void> }>

/** The side of goals that examines in a session of its own: it creates that session, sends it the brief of a batch as a system reminder, and reads what became of the round. */
export function createSessionExamining(
  calls: SessionCalls & ExaminerCalls,
  options: ExaminerOptions,
): SessionExamining {
  const reuseMs = options.reuseMs ?? EXAMINER_REUSE_MS
  const lastHanded = new Map<string, number>()
  const closing = new Set<Promise<void>>()
  const places = createExaminerPlaces(calls)
  const legalOf = (tenant: string) => {
    const parsed = tenantCodec.parse(tenant)
    return parsed.ok ? parsed.value : undefined
  }
  const warm = (examiner: string | null): examiner is string => {
    const last = lastHanded.get(examiner ?? '') ?? Number.NEGATIVE_INFINITY
    return options.now() - last < reuseMs
  }

  async function send(
    tenant: TenantId,
    session: SessionId,
    batch: Parameters<GoalExamining['hand']>[1],
  ) {
    const sent = await calls.work.send({
      ...requestOf(tenant, batch),
      session,
      input: id => reminderInput('examine', id, batch.brief),
    })
    if (sent.kind === 'arrived') return 'sent'
    return sent.kind === 'refused' ? 'gone' : 'unknown'
  }

  async function inNew(
    tenant: TenantId,
    batch: Parameters<GoalExamining['hand']>[1],
    place: SessionPlace,
  ): Promise<HandAnswer> {
    const ids = sourceRequestIdentities(requestOf(tenant, batch))
    const at = { tenant, session: ids.session }
    const stopped = await places.makeAt({ ...at, operation: ids.create }, place)
    if (stopped === 'elsewhere') letGo(at)
    if (stopped !== null) return stopped === 'elsewhere' ? MOVED : stopped
    const sent = await send(tenant, ids.session, batch)
    if (sent === 'sent') lastHanded.set(ids.session, options.now())
    return sent === 'sent'
      ? { kind: 'handed', examiner: ids.session }
      : { kind: sent === 'gone' ? 'refused' : 'unknown' }
  }

  async function standingOf(tenant: string, examiner: string) {
    const legal = legalOf(tenant)
    if (legal === undefined) return 'gone' as const
    const at = { tenant: legal, session: examiner as SessionId }
    const now = await calls.work.standing(at).catch(() => UNAVAILABLE)
    if (now.kind === 'unavailable') return null
    return { at, standing: examinerStanding(now), failed: lastFailed(now) }
  }

  async function archived(at: At) {
    for (let look = 0; look < CLOSE_LOOKS; look += 1) {
      const standing = examinerStanding(await calls.work.standing(at).catch(() => UNAVAILABLE))
      if (standing === 'gone') return
      if (standing === 'quiet') break
      await options.wait(CLOSE_WAIT_MS)
    }
    await calls.archive({ ...at, operation: operation('archive', [at.session]) })
  }

  function letGo(at: At): void {
    lastHanded.delete(at.session)
    const over = archived(at)
      .catch(() => undefined)
      .finally(() => void closing.delete(over))
    closing.add(over)
  }

  /** Stops the round of an examination that took longer than the tenant allows. From then on it is over, with nothing handed in. */
  async function expired(tenant: string, batch: BatchOut, at: At, run: string | null) {
    const began = lastHanded.get(at.session) ?? options.now()
    lastHanded.set(at.session, began)
    const limit = await options.limitMs(tenant).catch(() => null)
    if (run === null || limit === null || options.now() - began <= limit) return
    const name = operation('expire', [tenant, at.session, batch.request])
    await calls.cancelRun({ ...at, operation: name, run })
  }

  return {
    async idle() {
      while (closing.size > 0) await Promise.all(closing)
    },

    async hand(tenant, batch) {
      const legal = legalOf(tenant)
      if (legal === undefined) return { kind: 'refused' }
      const placed = await places.beside(legal, batch.session as SessionId)
      if (placed === null) return { kind: 'unknown' }
      if (placed.kind === 'unusable') return { kind: 'refused', detail: placed.detail }
      const { place } = placed
      if (!warm(batch.examiner)) return inNew(legal, batch, place)
      const there = await places.worksAt(legal, batch.examiner as SessionId, place)
      if (there === null) return { kind: 'unknown' }
      if (!there) return inNew(legal, batch, place)
      const sent = await send(legal, batch.examiner as SessionId, batch)
      if (sent === 'gone') return inNew(legal, batch, place)
      if (sent === 'unknown') return { kind: 'unknown' }
      lastHanded.set(batch.examiner, options.now())
      return { kind: 'handed', examiner: batch.examiner }
    },

    async calls(tenant, examiner, request) {
      const legal = legalOf(tenant)
      if (legal === undefined) return { kind: 'read', value: [] }
      const at = { tenant: legal, session: examiner as SessionId }
      const brief = await calls
        .reminderWith({ ...at, line: `Batch: ${request}` })
        .catch(() => UNAVAILABLE)
      if (brief.kind !== 'read') return UNAVAILABLE
      if (brief.value === null) return { kind: 'read', value: [] }
      const since = encodePosition({ session: at.session, entry: brief.value })
      return options.history.calls(tenant, examiner, since).catch(() => UNAVAILABLE)
    },

    async ended(tenant, batch) {
      if (batch.examiner === null) return 'unknown'
      const found = await standingOf(tenant, batch.examiner)
      if (found === null) return 'unknown'
      if (found === 'gone' || found.standing === 'gone') return 'ended'
      if (found.standing === 'quiet') return found.failed ? 'broke-off' : 'ended'
      await expired(tenant, batch, found.at, found.standing.run)
      return 'going'
    },

    async cancel(tenant, batch) {
      if (batch.examiner === null) return
      const found = await standingOf(tenant, batch.examiner)
      if (found === null || found === 'gone' || typeof found.standing === 'string') return
      const { run, initial } = found.standing
      const session = found.at.session
      const brief = sourceRequestIdentities({ ...requestOf(found.at.tenant, batch), session }).input
      if (run === null || !initial.includes(brief)) return
      const name = operation('cancel', [tenant, session, batch.request])
      await calls.cancelRun({ ...found.at, operation: name, run })
    },

    async close(tenant, examiner) {
      const legal = legalOf(tenant)
      if (legal !== undefined) letGo({ tenant: legal, session: examiner as SessionId })
    },
  }
}
