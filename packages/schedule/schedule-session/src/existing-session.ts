import type {
  ScheduleExecutorJob,
  ScheduleJobExecutor,
  ScheduleWork,
} from '@omne-harness/schedule-contract'
import { aimsOfJobs, type AimsOfJobs } from './aims.ts'
import { identitiesOf, type JobIdentities } from './identities.ts'
import {
  acceptanceOf,
  at,
  jobInSession,
  later,
  whenQuiet,
  withoutAims,
  writtenRefusal,
  never,
  unknown,
  type Facts,
} from './job-in-session.ts'
import type { ExecutorCalls, SessionCalls } from './ports.ts'

type AgentWork = Extract<ScheduleWork, { kind: 'agent' }>
type Carried = Readonly<{ ids: JobIdentities; work: AgentWork; job: ScheduleExecutorJob }>

const CONFIRMED = { kind: 'confirmed' } as const
const UNAVAILABLE = { kind: 'unavailable' } as const
const ABSENT = 'the session does not exist'
const CLOSED = 'the session takes no work any more'
const BUSY = 'the session is busy'
const HAS_AIM = 'the session already has a goal in progress'

/** Why this path never carries out the work, by its own word; null when it does. */
const refusalOf = (work: ScheduleWork): string | null =>
  work.kind !== 'agent' || work.session.mode !== 'existing'
    ? 'this executor carries out agent work in an existing session only'
    : null

async function carried(aims: AimsOfJobs, job: ScheduleExecutorJob): Promise<Carried | string> {
  const refusal = await writtenRefusal(aims, refusalOf, job.work)
  if (refusal !== null) return refusal
  const work = job.work as AgentWork
  const named = work.session.mode === 'existing' ? work.session.sessionRef : undefined
  const ids = identitiesOf(job, named)
  return ids === null ? 'a Job of no tenant runs in no session' : { ids, work, job }
}

/** Why the Job cannot open a round of its own in the session now; null when it can. An aim of another that goes on is told before a busy session. */
function blockOf({ standing, found }: Facts): string | null {
  if (found.kind === 'another' || (found.kind === 'own' && found.aim.end === null)) return HAS_AIM
  return standing.quiet ? null : BUSY
}

function existingSessionAcceptance(
  sessions: SessionCalls,
  aims: AimsOfJobs,
): NonNullable<ScheduleJobExecutor['accepts']> {
  const judged = acceptanceOf(aims, refusalOf)
  return async (work, owner) => {
    const answer = await judged(work, owner)
    if (answer.kind !== 'accepted' || owner.kind !== 'tenant') return answer
    const session =
      work.kind === 'agent' && work.session.mode === 'existing' ? work.session.sessionRef : ''
    const standing = await sessions
      .standing({ tenant: owner.tenantId, session })
      .catch(() => UNAVAILABLE)
    if (standing.kind !== 'read') return unknown('the session cannot be read now')
    if (standing.value === null) return { kind: 'refused', reason: ABSENT }
    return standing.value.usable ? answer : { kind: 'refused', reason: CLOSED }
  }
}

/** Carries out agent work in a session that exists: the Job opens a round of its own there by setting its aim, and never joins a round of another. */
export function createExistingSessionExecutor(calls: ExecutorCalls): ScheduleJobExecutor {
  const { sessions } = calls
  const aims = aimsOfJobs(calls)
  const inSession = jobInSession(sessions, aims)

  /** Whether the round going now is the one this start opened; null when no round is going or it cannot be told. */
  async function openedHere(ids: JobIdentities, start: string | null) {
    if (start === null) return UNAVAILABLE
    const going = await sessions.roundGoing(at(ids)).catch(() => UNAVAILABLE)
    if (going.kind !== 'read' || going.value === null) return going
    const own = aims.opened({ tenant: ids.tenant, start, ...going.value })
    return own === null ? UNAVAILABLE : ({ kind: 'read', value: own } as const)
  }

  /** Sets the aim of the Job. A round another input opened is not the Job's: the aim just set is cancelled and the Job waits. */
  async function begin({ ids, work, job }: Carried, { standing }: Facts) {
    const set = await aims.set(ids, job, work.instruction)
    if (set.kind === 'taken') return later(HAS_AIM)
    if (set.kind === 'refused') return never(set.reason)
    if (set.kind !== 'set') return unknown('whether the goal was set is not known')
    const opened = await openedHere(ids, set.start)
    if (opened.kind === 'read' && opened.value === false) {
      const cancelled = await aims.stop(ids, 'cancel')
      return cancelled.kind === 'done'
        ? whenQuiet(BUSY)
        : unknown('whether the goal set in a round of another was cancelled is not known')
    }
    const running = opened.kind === 'read' ? opened.value === true : await inSession.running(ids)
    return { kind: 'started', executionRef: standing.line, running } as const
  }

  return {
    accepts: existingSessionAcceptance(sessions, aims),

    async describe(job) {
      const taken = await carried(aims, job)
      return typeof taken === 'string' ? null : inSession.describe(taken.ids)
    },

    async check(job) {
      const taken = await carried(aims, job)
      if (typeof taken === 'string') return { kind: 'unsupported', reason: taken }
      const missing = withoutAims(aims)
      if (missing !== null)
        return missing.kind === 'unknown'
          ? missing
          : { kind: 'unavailable', reason: missing.reason }
      const facts = await inSession.factsOf(taken.ids)
      if (facts === 'unknown') return unknown('the session cannot be read now')
      if (facts === 'no-session') return { kind: 'unavailable', reason: ABSENT }
      if (!facts.standing.usable) return { kind: 'unavailable', reason: CLOSED }
      if (facts.found.kind === 'own') return { kind: 'ready' }
      const block = blockOf(facts)
      return block === null ? { kind: 'ready' } : { kind: 'unavailable', reason: block }
    },

    async start(job) {
      const taken = await carried(aims, job)
      if (typeof taken === 'string') return never(taken)
      const missing = withoutAims(aims)
      if (missing !== null) return missing
      const facts = await inSession.factsOf(taken.ids)
      if (facts === 'unknown') return unknown('the session cannot be read now')
      if (facts === 'no-session') return never(ABSENT)
      const { standing, found } = facts
      if (found.kind === 'own')
        return { kind: 'started', executionRef: standing.line, running: standing.run !== null }
      if (!standing.usable) return never(CLOSED)
      const block = blockOf(facts)
      if (block === null) return begin(taken, facts)
      return block === BUSY ? whenQuiet(block) : later(block)
    },

    async inspect(job) {
      const taken = await carried(aims, job)
      if (typeof taken === 'string') return never(taken)
      return inSession.inspect(taken.ids, job.executionRef !== null)
    },

    async requestStop(job, urgency) {
      const taken = await carried(aims, job)
      return typeof taken === 'string' ? CONFIRMED : inSession.requestStop(taken.ids, urgency)
    },
  }
}
