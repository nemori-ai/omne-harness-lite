import type {
  GoalAction,
  GoalAuthority,
  GoalCalls,
  GoalClosures,
  GoalDecisions,
  GoalExamining,
  GoalHistory,
  GoalLines,
  GoalSessions,
} from '@omne-harness/goal'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { checkedPrincipal } from './check-subject.ts'
import type { WhoAsks } from './host.ts'
import type { Mounted } from './parts.ts'
import { GOAL_COMPONENT } from './declares.ts'

/** Schedule sets the aims of its Jobs as itself, in the sessions it created. */
const SCHEDULE_COMPONENT = 'schedule'

const UNAVAILABLE = { kind: 'unavailable' } as const

export function lateLines(holder: Mounted): GoalLines {
  return { read: (...input) => holder.lines?.read(...input) ?? Promise.resolve(UNAVAILABLE) }
}

/** The session port as it is mounted now. While the side that knows sessions is not up every read is unavailable and no reminder is sent. */
export function lateSessions(holder: Mounted): GoalSessions {
  return {
    facts: (...input) => holder.sessions?.facts(...input) ?? Promise.resolve(UNAVAILABLE),
    asked: (...input) => holder.sessions?.asked(...input) ?? Promise.resolve(UNAVAILABLE),
    wake: (...input) => holder.sessions?.wake(...input) ?? Promise.resolve('unknown'),
    running: (...input) => holder.sessions?.running(...input) ?? Promise.resolve(UNAVAILABLE),
    begins: (...input) => holder.sessions?.begins(...input) ?? Promise.resolve(UNAVAILABLE),
  }
}

export function lateClosures(holder: Mounted): GoalClosures {
  return {
    told: (...input) =>
      holder.closures?.told(...input) ?? Promise.resolve({ kind: 'unavailable' } as const),
  }
}

export function lateExamining(holder: Mounted): GoalExamining {
  return {
    hand: (...input) => holder.examining?.hand(...input) ?? Promise.resolve({ kind: 'unknown' }),
    calls: (...input) => holder.examining?.calls(...input) ?? Promise.resolve(UNAVAILABLE),
    ended: (...input) => holder.examining?.ended(...input) ?? Promise.resolve('unknown'),
    cancel: (...input) => holder.examining?.cancel(...input) ?? Promise.resolve(),
    close: (...input) => holder.examining?.close(...input) ?? Promise.resolve(),
  }
}

/** The check of cited calls as it is mounted now: no basis while the row that knows Session is not started. */
export function lateCalls(holder: Mounted): GoalCalls {
  return { cited: (...input) => holder.calls?.cited(...input) ?? Promise.resolve(UNAVAILABLE) }
}

export function lateHistory(holder: Mounted): GoalHistory {
  return {
    calls: (...input) => holder.history?.calls(...input) ?? Promise.resolve(UNAVAILABLE),
    said: (...input) => holder.history?.said(...input) ?? Promise.resolve(UNAVAILABLE),
  }
}

export function lateDecisions(holder: Mounted): GoalDecisions {
  return { ask: input => holder.decisions?.ask(input) ?? Promise.resolve(null) }
}

/** What the work of a session may ask: of its own goal, and of the goal it examines for. Whether it examines for one is the goal's own record, not asked here. Nothing here changes a goal without an answered card or a verdict. */
const OF_THE_AGENT: ReadonlySet<GoalAction> = new Set([
  'read',
  'propose',
  'confirm',
  'track',
  'brief',
  'submit',
])

export type AuthorityPorts = Readonly<{
  whoAsks(subject: unknown, tenant: TenantId): Promise<WhoAsks>
}>

/** What only a person does to the goal of a session of their tenant. Whether somebody attends that session is the goal's own rule, not asked here. */
const OF_THE_PERSON: ReadonlySet<GoalAction> = new Set([
  'read',
  'set',
  'revise',
  'pause',
  'resume',
  'cancel',
  'settle-by-exit',
  'choose-judge',
])

const OF_THE_CREATOR: ReadonlySet<GoalAction> = new Set(['read', 'set', 'cancel', 'abort'])
const OF_THE_SYSTEM: Readonly<Record<string, 'creator' | 'examining'>> = {
  [SCHEDULE_COMPONENT]: 'creator',
  [GOAL_COMPONENT]: 'examining',
}

type Standing =
  | 'unavailable'
  | 'none'
  | 'person'
  | 'creator'
  | 'examining'
  | Readonly<{ session: string }>

function standingOf(who: WhoAsks): Standing {
  switch (who.kind) {
    case 'session':
      return { session: who.session }
    case 'system':
      return OF_THE_SYSTEM[who.component] ?? 'none'
    case 'nobody':
      return 'none'
    default:
      return who.kind
  }
}

export type AuthorityOptions = Readonly<{ agentSets: boolean }>

export function createGoalAuthority(
  ports: AuthorityPorts,
  options: AuthorityOptions,
): GoalAuthority {
  const ofTheAgent = options.agentSets ? new Set([...OF_THE_AGENT, 'set' as const]) : OF_THE_AGENT
  return {
    async decide(caller, session, action) {
      const tenant = tenantCodec.parse(caller.tenant)
      if (!tenant.ok) return 'denied'
      const checked = checkedPrincipal(caller.subject)
      const who = await ports
        .whoAsks(checked ?? caller.subject, tenant.value)
        .catch(() => ({ kind: 'unavailable' }) as const)
      const standing = standingOf(who)
      if (standing === 'unavailable') return 'unavailable'
      if (!allowed(standing, checked !== undefined, session, action, ofTheAgent)) return 'denied'
      return typeof standing === 'object' ? 'permitted-as-its-work' : 'permitted'
    },
  }
}

/** What each standing may ask: a person what only a person does; the creator of a session nobody attends to set, read, cancel and abort; the work of a session what its agent does through its tool, and to set its own goal where the assembly lets it; the check of that work only to observe. */
function allowed(
  standing: Exclude<Standing, 'unavailable'>,
  checking: boolean,
  session: string,
  action: GoalAction,
  ofTheAgent: ReadonlySet<GoalAction>,
): boolean {
  if (standing === 'none') return false
  if (standing === 'person') return !checking && OF_THE_PERSON.has(action)
  if (standing === 'creator') return !checking && OF_THE_CREATOR.has(action)
  if (standing === 'examining') return !checking && action === 'rerun'
  if (standing.session !== session) return false
  return checking ? action === 'observe' : ofTheAgent.has(action)
}
