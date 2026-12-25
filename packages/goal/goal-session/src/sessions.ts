import type {
  Driven,
  GoalSessions,
  PortRead,
  SendAnswer,
  SessionFacts,
  WorkLine,
} from '@omne-harness/goal'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  standingOf,
  type InputId,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { continueText, impliedText, reminderInput, resumeText, startText } from './inputs.ts'
import type { SessionCalls } from './ports.ts'
import { encodePosition } from './positions.ts'
import { addressOf, sessionOf } from './segments.ts'
import { GOAL_SOURCES } from './sources.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
const read = <T>(value: T): PortRead<T> => ({ kind: 'read', value })
const textOf = (wake: Parameters<GoalSessions['wake']>[1]): string => {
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

type At = Readonly<{ tenant: TenantId; session: SessionId }>

/** How long a reminder may take from its acceptance to the round it was accepted into. */
const ARRIVES_IN_MS = 2_000
const LOOK_EVERY_MS = 20

/** Whether an accepted input is still on its way into the round in progress: that round could go on without it. */
const onItsWay = (work: WorkSnapshot, input: InputId): boolean =>
  work.run.kind === 'active' &&
  work.pending.includes(input) &&
  !work.handed.includes(input) &&
  !work.run.initial.includes(input)

/** The sessions of a line of work as Session gives them: whether somebody attends the one the work is in, and the reminders a goal sends. */
export function createGoalSessions(
  calls: SessionCalls,
  wait: (ms: number) => Promise<void>,
): GoalSessions {
  /** Whether that round is the first one of its session. */
  async function isFirst(at: At, run: string): Promise<PortRead<boolean>> {
    const first = await calls.firstRun(at).catch(() => UNAVAILABLE)
    return first.kind === 'read' ? read(first.value === run) : UNAVAILABLE
  }

  const stand = async (tenant: TenantId, work: WorkLine) =>
    calls.lines.standing({ tenant, session: addressOf(work) }).catch(() => UNAVAILABLE)

  /** Whether an input the work took is in the round in progress, whichever session that round is in now. */
  async function arrived(at: At, input: InputId): Promise<boolean> {
    for (let waited = 0; ; waited += LOOK_EVERY_MS) {
      const now = await calls.lines.standing(at).catch(() => UNAVAILABLE)
      if (now.kind === 'none') return true
      if (now.kind !== 'work') return false
      if (!onItsWay(now.work, input)) return true
      if (waited >= ARRIVES_IN_MS) return false
      await wait(LOOK_EVERY_MS)
    }
  }

  /** The input that opened the round in progress. The first round of a session that took the work over goes on with the one that handed it on. */
  async function openedOn(
    tenant: TenantId,
    segments: readonly SessionId[],
  ): Promise<PortRead<Driven | null>> {
    for (const [back, session] of segments.toReversed().entries()) {
      const at = { tenant, session }
      const opened = await calls.opened({ ...at, closed: back > 0 }).catch(() => UNAVAILABLE)
      if (opened.kind !== 'read') return UNAVAILABLE
      if (opened.value === null) return read(null)
      const { since, text, run } = opened.value
      const goesOn = back < segments.length - 1 ? await isFirst(at, run) : read(false)
      if (goesOn.kind !== 'read') return UNAVAILABLE
      if (!goesOn.value) return read({ since: encodePosition({ session, entry: since }), text })
    }
    return read(null)
  }

  return {
    async facts(tenant, work): Promise<PortRead<SessionFacts | null>> {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return read(null)
      const now = await stand(legal, work)
      if (now.kind === 'none') return read(null)
      if (now.kind !== 'work') return UNAVAILABLE
      const at = { tenant: legal, session: now.session }
      const head = await calls.head(at).catch(() => UNAVAILABLE)
      if (head.kind !== 'read') return UNAVAILABLE
      const drives = await calls.drives({ ...at, work: now.work }).catch(() => UNAVAILABLE)
      if (drives.kind !== 'read') return UNAVAILABLE
      const opened = drives.value ? await openedOn(legal, now.segments) : read(null)
      if (opened.kind !== 'read') return UNAVAILABLE
      const where = await calls.where({ ...at, work: now.work }).catch(() => UNAVAILABLE)
      if (where.kind !== 'read') return UNAVAILABLE
      const { attendance } = standingOf(now.work)
      const moment = encodePosition({ session: at.session, entry: head.value })
      return read({ attendance, moment, drive: opened.value, where: where.value })
    },

    async running(tenant, work) {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return UNAVAILABLE
      const now = await stand(legal, work)
      if (now.kind === 'none') return read(false)
      return now.kind === 'work' ? read(now.stands === 'running') : UNAVAILABLE
    },

    async begins(tenant, work) {
      const legal = legalTenantOf(tenant)
      const now = legal === undefined ? UNAVAILABLE : await stand(legal, work)
      if (legal === undefined || now.kind !== 'work') return UNAVAILABLE
      const at = { tenant: legal, session: now.session }
      const opened = await calls.opened({ ...at, closed: false }).catch(() => UNAVAILABLE)
      if (opened.kind !== 'read') return UNAVAILABLE
      return opened.value === null ? read(false) : isFirst(at, opened.value.run)
    },

    async asked(tenant, work) {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return read(null)
      const now = await stand(legal, work)
      if (now.kind === 'none') return read(null)
      if (now.kind === 'unavailable') return UNAVAILABLE
      for (const [back, session] of now.segments.toReversed().entries()) {
        const closed = back > 0 || now.kind === 'on-the-way'
        const said = await calls.asked({ tenant: legal, session, closed }).catch(() => UNAVAILABLE)
        if (said.kind !== 'read') return UNAVAILABLE
        if (said.value !== null)
          return read({ ...said.value, at: encodePosition({ session, entry: said.value.at }) })
      }
      return read(null)
    },

    async wake(tenant, wake): Promise<SendAnswer> {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return 'refused'
      const text = textOf(wake)
      const sent = await calls.lines.send({
        tenant: legal,
        address: sessionOf(wake.session),
        source: GOAL_SOURCES[wake.kind],
        request: wake.request,
        input: id => reminderInput(wake.kind, id, text),
      })
      if (sent.kind !== 'arrived') return sent.kind === 'refused' ? 'refused' : 'unknown'
      const { session, input } = sent
      const inTime = wake.kind !== 'continue' || (await arrived({ tenant: legal, session }, input))
      return inTime ? 'sent' : 'unknown'
    },
  }
}
