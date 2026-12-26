import type {
  AimFound,
  AimNow,
  ScheduleExecutionAccount,
  ScheduleExecutorAcceptance,
  ScheduleExecutorInspection,
  ScheduleExecutorStop,
  ScheduleExecutorUnknown,
  ScheduleOwner,
  ScheduleWork,
} from '@omne-harness/schedule-contract'
import { NO_AIMS, type AimsOfJobs } from './aims.ts'
import type { JobIdentities } from './identities.ts'
import { endOf } from './outcome.ts'
import type { SessionCalls, SessionStanding } from './ports.ts'

export type Facts = Readonly<{ standing: SessionStanding; found: AimFound }>
type AgentWork = Extract<ScheduleWork, { kind: 'agent' }>

const CONFIRMED = { kind: 'confirmed' } as const
const UNAVAILABLE = { kind: 'unavailable' } as const
const UNREADABLE = 'the session or its goal cannot be read now'
export const unknown = (reason: string): ScheduleExecutorUnknown => ({ kind: 'unknown', reason })
export const never = (reason: string) =>
  ({ kind: 'notStarted', recoverable: false, reason }) as const
export const later = (reason: string) =>
  ({ kind: 'notStarted', recoverable: true, reason }) as const
export const whenQuiet = (reason: string) => ({ ...later(reason), busy: true }) as const
export const at = (ids: JobIdentities) => ({ tenant: ids.tenant, session: ids.session })

export function withoutAims(aims: AimsOfJobs) {
  const missing = aims.missing()
  if (missing === null) return null
  return missing === NO_AIMS ? later(missing) : unknown(missing)
}

type Refusal = (work: ScheduleWork) => string | null
/** Why a path never carries out the work as written: by its own word, or by that of whoever sets the aim. Null when it does, or when nobody is there to say. */
export async function writtenRefusal(
  aims: AimsOfJobs,
  refusalOf: Refusal,
  work: ScheduleWork,
): Promise<string | null> {
  const plain = refusalOf(work)
  if (plain !== null) return plain
  const { materials, instruction } = work as AgentWork
  if (materials.length > 0) return 'materials are not carried into a session yet'
  const checked = await aims.check(null, instruction)
  return checked.kind === 'refused' ? `instruction: ${checked.reason}` : null
}

/** Judges work before it is saved, for the tenant it would be saved under: as written, and by what that tenant allows. Where nobody sets aims it stands, and waits for somebody; what cannot be read leaves it unknown, never accepted. */
export function acceptanceOf(aims: AimsOfJobs, refusalOf: Refusal) {
  return async (work: ScheduleWork, owner: ScheduleOwner): Promise<ScheduleExecutorAcceptance> => {
    const missing = aims.missing()
    if (missing !== null && missing !== NO_AIMS) return unknown(missing)
    const written = await writtenRefusal(aims, refusalOf, work)
    if (written !== null) return { kind: 'refused', reason: written }
    if (owner.kind !== 'tenant' || missing !== null) return { kind: 'accepted' }
    const checked = await aims.check(owner.tenantId, (work as AgentWork).instruction)
    if (checked.kind === 'unavailable') return unknown(checked.reason)
    return checked.kind === 'valid'
      ? { kind: 'accepted' }
      : { kind: 'refused', reason: `instruction: ${checked.reason}` }
  }
}

type Abandoned = Readonly<{ kind: 'abandoned' }>
/** What the facts say of the Job. Abandoned: the session is at rest and nothing will go on with the aim, which did not end. */
function seen(
  facts: Facts | 'unknown' | 'no-session',
  begun: boolean,
): ScheduleExecutorInspection | Abandoned {
  if (facts === 'unknown') return unknown(UNREADABLE)
  if (facts === 'no-session') return later('the session of the Job is not there')
  const { standing, found } = facts
  if (found.kind !== 'own')
    return begun
      ? unknown('the session no longer carries the goal this Job set')
      : later('the goal of the Job is not set')
  const { handing, end } = found.aim
  if (!standing.quiet || handing) return { kind: 'running', executionRef: standing.line }
  return end === null ? { kind: 'abandoned' } : endOf(end)
}

/** What a Job reads and does in the session it runs in, the same whichever way the session came to be. */
export function jobInSession(sessions: SessionCalls, aims: AimsOfJobs) {
  async function factsOf(ids: JobIdentities): Promise<Facts | 'unknown' | 'no-session'> {
    const standing = await sessions.standing(at(ids)).catch(() => UNAVAILABLE)
    if (standing.kind !== 'read') return 'unknown'
    if (standing.value === null) return 'no-session'
    const found = await aims.find(ids)
    return found.kind === 'read' ? { standing: standing.value, found: found.value } : 'unknown'
  }

  async function aborted(ids: JobIdentities): Promise<ScheduleExecutorInspection> {
    const answer = await aims.stop(ids, 'abort')
    return answer.kind === 'done' && answer.end !== null
      ? endOf(answer.end)
      : unknown('whether the goal was aborted is not known')
  }

  async function began(tenant: string, line: string, aim: AimNow | null) {
    const nowhere = { session: line, after: null, run: null }
    if (aim === null || aim.since === null) return nowhere
    const read = await sessions.roundAfter({ tenant, ...aim.since }).catch(() => UNAVAILABLE)
    return read.kind === 'read' ? read.value : nowhere
  }

  return {
    factsOf,

    /** `begun`: an earlier start answered that the aim of the Job was set, so a session without it has lost it. */
    async inspect(ids: JobIdentities, begun: boolean): Promise<ScheduleExecutorInspection> {
      const first = seen(await factsOf(ids), begun)
      if (first.kind !== 'abandoned') return first
      const again = seen(await factsOf(ids), begun)
      return again.kind === 'abandoned' ? aborted(ids) : again
    },

    async requestStop(
      ids: JobIdentities,
      urgency: 'graceful' | 'forced',
    ): Promise<ScheduleExecutorStop> {
      const read = await aims.find(ids)
      if (read.kind !== 'read') return unknown(UNREADABLE)
      if (read.value.kind !== 'own') return CONFIRMED
      if (read.value.aim.end === null) {
        const cancelled = await aims.stop(ids, 'cancel')
        if (cancelled.kind !== 'done') return unknown('whether the goal was cancelled is not known')
      }
      const asked = await sessions
        .stop({ ...at(ids), request: ids.stop, urgency })
        .catch(() => 'later' as const)
      if (asked === 'stopped') return CONFIRMED
      return asked === 'asked'
        ? { kind: 'sent' }
        : unknown('the work of the Job is not at rest yet')
    },

    async describe(ids: JobIdentities): Promise<ScheduleExecutionAccount | null> {
      const facts = await factsOf(ids)
      if (typeof facts === 'string') return null
      const { standing, found } = facts
      const aim = found.kind === 'own' ? found.aim : null
      const { session, after: since, run } = await began(ids.tenant, standing.line, aim)
      const outcome = aim?.end?.reason ?? null
      const deliverables = aim?.deliverables ?? []
      return { adopted: standing.adopted, outcome, deliverables, session, since, run }
    },

    /** Whether a run of the session is going: asked after the aim was set, to say whether the work has begun. */
    async running(ids: JobIdentities): Promise<boolean> {
      const standing = await sessions.standing(at(ids)).catch(() => UNAVAILABLE)
      return standing.kind === 'read' && (standing.value?.run ?? null) !== null
    },
  }
}
