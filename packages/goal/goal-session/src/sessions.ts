import type {
  AfterExecution,
  BrokenRound,
  Driven,
  GoalSessions,
  PortRead,
  SendAnswer,
  SessionFacts,
} from '@omne-harness/goal'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  segmentOf,
  standingOf,
  type InputId,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  againText,
  continueText,
  impliedText,
  reminderInput,
  resumeText,
  startText,
} from './inputs.ts'
import type { SessionCalls } from './ports.ts'
import { encodePosition } from '@omne-harness/session-reading'
import { GOAL_SOURCES } from './sources.ts'

type Mended = NonNullable<Extract<AfterExecution, { kind: 'over' }>['broke']>

const UNAVAILABLE = { kind: 'unavailable' } as const
const read = <T>(value: T): PortRead<T> => ({ kind: 'read', value })
/** The failures that come again however often the round is begun again: a person has to mend what they stand on. */
const MENDED_BY_A_PERSON: readonly Mended[] = [
  'unit-paused',
  'cannot-fit',
  'handoffs-spent',
  'model-refused',
  'extension-stop',
]

const textOf = (wake: Parameters<GoalSessions['wake']>[1]): string => {
  if (wake.kind === 'again') return againText(wake.rendered, wake.open)
  if (wake.kind === 'continue')
    return wake.implied
      ? impliedText(wake.open, wake.left)
      : continueText(wake.open, wake.left, wake.progress)
  return wake.kind === 'start'
    ? startText(wake.rendered, wake.priorContext)
    : resumeText(wake.rendered)
}

function legalTenantOf(tenant: string) {
  const parsed = tenantCodec.parse(tenant)
  return parsed.ok ? parsed.value : undefined
}

const SOURCE_OF = {
  start: 'start',
  resume: 'resume',
  continue: 'continue',
  again: 'resume',
} as const

type At = Readonly<{ tenant: TenantId; session: SessionId }>

const PASSED = { kind: 'passed' } as const

/** How long a reminder may take from its acceptance to the round it was accepted into. */
const ARRIVES_IN_MS = 2_000
const LOOK_EVERY_MS = 20

/** Whether an accepted input is still on its way into the round in progress: that round could go on without it. */
const onItsWay = (work: WorkSnapshot, input: InputId): boolean =>
  work.run.kind === 'active' &&
  work.pending.includes(input) &&
  !work.handed.includes(input) &&
  !work.run.initial.includes(input)

type Standing = Extract<Awaited<ReturnType<SessionCalls['work']['standing']>>, { kind: 'work' }>

function lastOver({ stands, work }: Standing) {
  const last = work.executions?.at(-1)
  const outcome = last?.terminal?.outcome
  if (last === undefined || stands !== 'quiet') return null
  if (outcome !== 'failed' && outcome !== 'completed') return null
  return { run: last.run, execution: last.execution.execution, outcome }
}

/** The session of a goal as Session gives it: whether somebody attends it, what its round is about, and the reminders a goal sends. */
export function createGoalSessions(
  calls: SessionCalls,
  wait: (ms: number) => Promise<void>,
): GoalSessions {
  const stand = (at: At) => calls.work.standing(at).catch(() => UNAVAILABLE)

  /** Whether an input the session took is in the round in progress. */
  async function arrived(at: At, input: InputId): Promise<boolean> {
    for (let waited = 0; ; waited += LOOK_EVERY_MS) {
      const now = await stand(at)
      if (now.kind === 'none') return true
      if (now.kind !== 'work') return false
      if (!onItsWay(now.work, input)) return true
      if (waited >= ARRIVES_IN_MS) return false
      await wait(LOOK_EVERY_MS)
    }
  }

  async function mendedBy(at: At, run: string): Promise<PortRead<Mended | undefined>> {
    const failure = await calls.failure({ ...at, run }).catch(() => UNAVAILABLE)
    if (failure.kind !== 'read') return UNAVAILABLE
    return read(MENDED_BY_A_PERSON.find(kind => kind === failure.value))
  }

  /** The input the round in progress is about. A round that goes on with others that handed off is about the input of the first of them. */
  async function openedOn(at: At, work: WorkSnapshot): Promise<PortRead<Driven | null>> {
    if (work.run.kind !== 'active') return read(null)
    const run = work.goingOn?.runs[0] ?? work.run.run
    const opened = await calls.opened({ ...at, run }).catch(() => UNAVAILABLE)
    if (opened.kind !== 'read' || opened.value === null) return opened
    const { since: entry, text } = opened.value
    return read({ since: encodePosition({ session: at.session, entry }), text })
  }

  return {
    async facts(tenant, session): Promise<PortRead<SessionFacts | null>> {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return read(null)
      const at = { tenant: legal, session: session as SessionId }
      const now = await stand(at)
      if (now.kind === 'none') return read(null)
      if (now.kind !== 'work') return UNAVAILABLE
      const { work } = now
      const head = await calls.head(at).catch(() => UNAVAILABLE)
      if (head.kind !== 'read') return UNAVAILABLE
      const drives = await calls.drives({ ...at, work }).catch(() => UNAVAILABLE)
      if (drives.kind !== 'read') return UNAVAILABLE
      const drive = drives.value ? await openedOn(at, work) : read(null)
      if (drive.kind !== 'read') return UNAVAILABLE
      const where = await calls.where({ ...at, work }).catch(() => UNAVAILABLE)
      if (where.kind !== 'read') return UNAVAILABLE
      const { attendance } = standingOf(work)
      const moment = encodePosition({ session: at.session, entry: head.value })
      return read({ attendance, moment, drive: drive.value, where: where.value })
    },

    async running(tenant, session) {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return UNAVAILABLE
      const now = await stand({ tenant: legal, session: session as SessionId })
      if (now.kind === 'none') return read(false)
      if (now.kind !== 'work') return UNAVAILABLE
      const goesOn = now.stands === 'waiting' && now.work.goingOn !== undefined
      return read(now.stands === 'running' || goesOn)
    },

    async after(tenant, session, execution): Promise<PortRead<AfterExecution>> {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return UNAVAILABLE
      const at = { tenant: legal, session: session as SessionId }
      const now = await stand(at)
      if (now.kind === 'none') return read(PASSED)
      if (now.kind !== 'work') return UNAVAILABLE
      if (now.work.executions?.at(-1)?.execution.execution !== execution) return read(PASSED)
      if (now.stands === 'running') return read({ kind: 'ending' })
      const last = lastOver(now)
      if (last === null) return read(PASSED)
      const { outcome } = last
      if (outcome === 'completed') return read({ kind: 'over', outcome })
      const broke = await mendedBy(at, last.run)
      if (broke.kind === 'unavailable') return broke
      return read({ kind: 'over', outcome, ...(broke.value && { broke: broke.value }) })
    },

    async brokenRound(tenant, session): Promise<PortRead<BrokenRound | null>> {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return read(null)
      const at = { tenant: legal, session: session as SessionId }
      const now = await stand(at)
      if (now.kind === 'none') return read(null)
      if (now.kind !== 'work') return UNAVAILABLE
      const last = lastOver(now)
      if (last?.outcome !== 'failed') return read(null)
      const broke = await mendedBy(at, last.run)
      if (broke.kind === 'unavailable') return broke
      return read({ execution: last.execution, ...(broke.value && { broke: broke.value }) })
    },

    async begins(tenant, session) {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return UNAVAILABLE
      const at = { tenant: legal, session: session as SessionId }
      const now = await stand(at)
      if (now.kind !== 'work') return UNAVAILABLE
      return segmentOf(now.work) === 1 ? read(false) : calls.begins(at).catch(() => UNAVAILABLE)
    },

    async asked(tenant, session) {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return read(null)
      const at = { tenant: legal, session: session as SessionId }
      const said = await calls.asked(at).catch(() => UNAVAILABLE)
      if (said.kind !== 'read' || said.value === null) return said
      const { at: entry, text } = said.value
      return read({ at: encodePosition({ session: at.session, entry }), text })
    },

    async wake(tenant, wake): Promise<SendAnswer> {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return 'refused'
      const text = textOf(wake)
      const at = { tenant: legal, session: wake.session as SessionId }
      const sent = await calls.work.send({
        ...at,
        source: GOAL_SOURCES[SOURCE_OF[wake.kind]],
        request: wake.request,
        input: id => reminderInput(SOURCE_OF[wake.kind], id, text),
      })
      if (sent.kind !== 'arrived') return sent.kind === 'refused' ? 'refused' : 'unknown'
      const inTime = wake.kind !== 'continue' || (await arrived(at, sent.input))
      return inTime ? 'sent' : 'unknown'
    },
  }
}
