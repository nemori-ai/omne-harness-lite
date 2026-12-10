import type { GoalRefusal } from '@omne-harness/goal-contract'
import type {
  ScheduleExecutorJob,
  ScheduleJobExecutor,
  ScheduleWork,
} from '@omne-harness/schedule-contract'
import { identitiesOf, type JobIdentities } from './identities.ts'
import {
  acceptanceOf,
  at,
  instructionRefusal,
  jobInSession,
  never,
  readPriorContext,
  unknown,
} from './job-in-session.ts'
import { issuesText } from './outcome.ts'
import type { ExecutorCalls, JobRules } from './ports.ts'

type AgentWork = Extract<ScheduleWork, { kind: 'agent' }>
type NewWork = AgentWork & Readonly<{ session: Extract<AgentWork['session'], { mode: 'new' }> }>
type Carried = Readonly<{ ids: JobIdentities; work: NewWork }>

const CONFIRMED = { kind: 'confirmed' } as const
const UNAVAILABLE = { kind: 'unavailable' } as const
const UNKNOWN = { kind: 'unknown' } as const
export const refusalText = (refusal: GoalRefusal): string =>
  refusal.kind === 'invalid' ? issuesText(refusal.issues) : refusal.kind

/** Why this path never carries out the work as written; null when it does. */
function refusalOf(work: ScheduleWork, rules?: JobRules): string | null {
  if (work.kind !== 'agent' || work.session.mode !== 'new')
    return 'this executor carries out agent work in a new session only'
  return instructionRefusal(work, rules)
}

function carried(job: ScheduleExecutorJob): Carried | string {
  const ids = identitiesOf(job)
  if (ids === null) return 'a Job of no tenant runs in no session'
  const refusal = refusalOf(job.work)
  return refusal ?? { ids, work: job.work as NewWork }
}

async function checkNewResources(
  calls: ExecutorCalls,
  tenant: string,
  session: NewWork['session'],
): Promise<ReturnType<NonNullable<ScheduleJobExecutor['accepts']>> | null> {
  const agent = session.agentDefinitionRef
  const found = await calls.sessions.definition({ tenant, agent }).catch(() => UNAVAILABLE)
  if (found.kind !== 'read')
    return Promise.resolve(unknown('the Agent definition cannot be read now'))
  if (!found.value)
    return Promise.resolve({
      kind: 'refused',
      reason: `the tenant has no Agent definition ${agent}`,
    })
  if (session.workspace !== null && calls.sessions.workspace !== undefined) {
    const ws = await calls.sessions
      .workspace({ tenant, workspace: session.workspace })
      .catch(() => UNAVAILABLE)
    if (ws.kind !== 'read') return Promise.resolve(unknown('the workspace cannot be verified now'))
    if (ws.value !== null) return Promise.resolve({ kind: 'refused', reason: ws.value })
  }
  return null
}

/** Work in a new session stands while its definition, workspace and DRB can be selected by the owner. */
function newSessionAcceptance(calls: ExecutorCalls): NonNullable<ScheduleJobExecutor['accepts']> {
  const judged = acceptanceOf(calls, refusalOf)
  return async (work, owner) => {
    const answer = await judged(work, owner)
    if (answer.kind !== 'accepted' || work.kind !== 'agent' || work.session.mode !== 'new')
      return answer
    const drb = work.session.drbRef
    if (owner.kind !== 'tenant')
      return drb === undefined
        ? answer
        : { kind: 'refused', reason: 'work of no tenant selects no DRB' }
    const resourceIssue = await checkNewResources(calls, owner.tenantId, work.session)
    if (resourceIssue !== null) return resourceIssue
    if (drb === undefined) return answer
    const read = await calls.sessions
      .selectable({ tenant: owner.tenantId, drb })
      .catch(() => UNAVAILABLE)
    if (read.kind !== 'read') return unknown(`whether the DRB ${drb} is in use is not known now`)
    return read.value === null ? answer : { kind: 'refused', reason: read.value }
  }
}

/** Carries out agent work in a session of its own: the Job's instruction is the goal of that session, and the Job ends as that goal ends. */
export function createNewSessionExecutor(calls: ExecutorCalls): ScheduleJobExecutor {
  const { sessions, goals } = calls
  const inSession = jobInSession(calls)

  return {
    accepts: newSessionAcceptance(calls),

    async describe(job) {
      const taken = carried(job)
      return typeof taken === 'string' ? null : inSession.describe(taken.ids)
    },

    async check(job) {
      const taken = carried(job)
      if (typeof taken === 'string') return { kind: 'unsupported', reason: taken }
      const agent = taken.work.session.agentDefinitionRef
      const found = await sessions
        .definition({ tenant: taken.ids.tenant, agent })
        .catch(() => UNAVAILABLE)
      if (found.kind !== 'read') return unknown('the Agent definition cannot be read now')
      if (found.value) return { kind: 'ready' }
      return { kind: 'unavailable', reason: `the tenant has no Agent definition ${agent}` }
    },

    async start(job) {
      const taken = carried(job)
      if (typeof taken === 'string') return never(taken)
      const { ids, work } = taken
      const { agentDefinitionRef: agent, modes, workspace, drbRef } = work.session
      const parent = work.returnTo?.targetRef ?? null
      const creation = { agent, modes, workspace, drb: drbRef ?? null, parent }
      const created = await sessions
        .create({ ...at(ids), operation: ids.create, creation })
        .catch(() => UNKNOWN)
      if (created.kind === 'unknown') return unknown('whether the session was created is not known')
      if (created.kind === 'refused')
        return { kind: 'notStarted', recoverable: created.recoverable, reason: created.reason }
      const priorContext = await readPriorContext(goals, ids.tenant, job)
      const set = await goals
        .set({
          ...at(ids),
          operation: ids.goal,
          by: ids.by,
          draft: work.instruction,
          ...(priorContext === null ? {} : { priorContext }),
        })
        .catch(() => UNKNOWN)
      if (set.kind === 'refused') return never(`goal: ${refusalText(set.reason)}`)
      if (set.kind !== 'done') return unknown('whether the goal was set is not known')
      return { kind: 'started', executionRef: ids.session, running: await inSession.running(ids) }
    },

    async inspect(job) {
      const taken = carried(job)
      if (typeof taken === 'string') return never(taken)
      return inSession.inspect(taken.ids, job.executionRef !== null)
    },

    async requestStop(job, urgency) {
      const taken = carried(job)
      return typeof taken === 'string' ? CONFIRMED : inSession.requestStop(taken.ids, urgency)
    },
  }
}
