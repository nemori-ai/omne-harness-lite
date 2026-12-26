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
  never,
  unknown,
  withoutAims,
  writtenRefusal,
} from './job-in-session.ts'
import type { ExecutorCalls, SessionCalls } from './ports.ts'

type AgentWork = Extract<ScheduleWork, { kind: 'agent' }>
type NewWork = AgentWork & Readonly<{ session: Extract<AgentWork['session'], { mode: 'new' }> }>
type Carried = Readonly<{ ids: JobIdentities; work: NewWork }>

const CONFIRMED = { kind: 'confirmed' } as const
const UNAVAILABLE = { kind: 'unavailable' } as const
const UNKNOWN = { kind: 'unknown' } as const
/** Why this path never carries out the work, by its own word; null when it does. */
const refusalOf = (work: ScheduleWork): string | null =>
  work.kind !== 'agent' || work.session.mode !== 'new'
    ? 'this executor carries out agent work in a new session only'
    : null

async function carried(aims: AimsOfJobs, job: ScheduleExecutorJob): Promise<Carried | string> {
  const ids = identitiesOf(job)
  if (ids === null) return 'a Job of no tenant runs in no session'
  const refusal = await writtenRefusal(aims, refusalOf, job.work)
  return refusal ?? { ids, work: job.work as NewWork }
}

async function checkNewResources(
  sessions: SessionCalls,
  tenant: string,
  session: NewWork['session'],
): Promise<ReturnType<NonNullable<ScheduleJobExecutor['accepts']>> | null> {
  const agent = session.agentDefinitionRef
  const found = await sessions.definition({ tenant, agent }).catch(() => UNAVAILABLE)
  if (found.kind !== 'read')
    return Promise.resolve(unknown('the Agent definition cannot be read now'))
  if (!found.value)
    return Promise.resolve({
      kind: 'refused',
      reason: `the tenant has no Agent definition ${agent}`,
    })
  if (session.workspace !== null && sessions.workspace !== undefined) {
    const ws = await sessions
      .workspace({ tenant, workspace: session.workspace })
      .catch(() => UNAVAILABLE)
    if (ws.kind !== 'read') return Promise.resolve(unknown('the workspace cannot be verified now'))
    if (ws.value !== null) return Promise.resolve({ kind: 'refused', reason: ws.value })
  }
  return null
}

/** Work in a new session stands while its definition, workspace and DRB can be selected by the owner. */
function newSessionAcceptance(
  sessions: SessionCalls,
  aims: AimsOfJobs,
): NonNullable<ScheduleJobExecutor['accepts']> {
  const judged = acceptanceOf(aims, refusalOf)
  return async (work, owner) => {
    const answer = await judged(work, owner)
    if (answer.kind !== 'accepted' || work.kind !== 'agent' || work.session.mode !== 'new')
      return answer
    const drb = work.session.drbRef
    if (owner.kind !== 'tenant')
      return drb === undefined
        ? answer
        : { kind: 'refused', reason: 'work of no tenant selects no DRB' }
    const resourceIssue = await checkNewResources(sessions, owner.tenantId, work.session)
    if (resourceIssue !== null) return resourceIssue
    if (drb === undefined) return answer
    const read = await sessions.selectable({ tenant: owner.tenantId, drb }).catch(() => UNAVAILABLE)
    if (read.kind !== 'read') return unknown(`whether the DRB ${drb} is in use is not known now`)
    return read.value === null ? answer : { kind: 'refused', reason: read.value }
  }
}

/** Carries out agent work in a session of its own: the Job's instruction is the aim of that session, and the Job ends as that aim ends. */
export function createNewSessionExecutor(calls: ExecutorCalls): ScheduleJobExecutor {
  const { sessions } = calls
  const aims = aimsOfJobs(calls)
  const inSession = jobInSession(sessions, aims)

  return {
    accepts: newSessionAcceptance(sessions, aims),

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
      const agent = taken.work.session.agentDefinitionRef
      const found = await sessions
        .definition({ tenant: taken.ids.tenant, agent })
        .catch(() => UNAVAILABLE)
      if (found.kind !== 'read') return unknown('the Agent definition cannot be read now')
      if (found.value) return { kind: 'ready' }
      return { kind: 'unavailable', reason: `the tenant has no Agent definition ${agent}` }
    },

    async start(job) {
      const taken = await carried(aims, job)
      if (typeof taken === 'string') return never(taken)
      const missing = withoutAims(aims)
      if (missing !== null) return missing
      const { ids, work } = taken
      const {
        agentDefinitionRef: agent,
        modes,
        workspace,
        drbRef,
        carried: marks = [],
      } = work.session
      const parent = work.returnTo?.targetRef ?? null
      const creation = { agent, modes, workspace, drb: drbRef ?? null, carried: marks, parent }
      const created = await sessions
        .create({ ...at(ids), operation: ids.create, creation })
        .catch(() => UNKNOWN)
      if (created.kind === 'unknown') return unknown('whether the session was created is not known')
      if (created.kind === 'refused')
        return { kind: 'notStarted', recoverable: created.recoverable, reason: created.reason }
      const set = await aims.set(ids, job, work.instruction)
      if (set.kind === 'refused') return never(set.reason)
      if (set.kind === 'taken') return never('the session of the Job has the aim of another')
      if (set.kind !== 'set') return unknown('whether the goal was set is not known')
      return { kind: 'started', executionRef: ids.session, running: await inSession.running(ids) }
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
