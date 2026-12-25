import type { Context } from '@deepseek-ai/cordis'
import type {
  GoalCalls,
  GoalClosures,
  GoalDecisions,
  GoalExamining,
  GoalHistory,
  GoalLines,
  GoalSessions,
} from '@omne-harness/goal'
import type { ExaminationSettings } from '@omne-harness/goal-local'
import type { GoalChangePublisher } from './changes.ts'

/** What the contributing rows of goals mount for the provider: read at each call, absent while a row is not started. */
export type GoalHolder = {
  lines: GoalLines | null
  sessions: GoalSessions | null
  calls: GoalCalls | null
  history: GoalHistory | null
  decisions: GoalDecisions | null
  examining: GoalExamining | null
  changes: GoalChangePublisher | null
  /** Whoever tells people that a goal settled; mounted by the row that makes goals a source of notification. */
  closures?: GoalClosures | null
  /** What a tenant set of examinations, read at each use; null from it when that cannot be read. */
  examination: ((tenant: string) => Promise<ExaminationSettings | null>) | null
  /** Whether the agent of a session may set its own goal, as the goal row was assembled; false while that row is not started. */
  agentSets: boolean
}

const holders = new WeakMap<Context, GoalHolder>()

export function goalHolder(ctx: Context): GoalHolder {
  const root = ctx.root
  const found = holders.get(root)
  if (found !== undefined) return found
  const created: GoalHolder = {
    lines: null,
    sessions: null,
    calls: null,
    history: null,
    decisions: null,
    examining: null,
    changes: null,
    closures: null,
    examination: null,
    agentSets: false,
  }
  holders.set(root, created)
  return created
}
