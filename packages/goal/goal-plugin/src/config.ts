import { GOAL_COMMAND_PROMPT } from '@omne-harness/goal-command'
import { goalPolicySchema } from '@omne-harness/goal-local'
import { EXAMINER_REUSE_MS } from '@omne-harness/goal-session'
import { z } from 'zod'

const count = z.number().int().positive()
const text = z.string().min(1)

/** What a deployment sets of goals where it lists this plugin. */
export const goalConfigSchema = z.strictObject({
  policy: goalPolicySchema,
  /** The decision calls of a judging: how often one is asked after, and how long it may take. */
  decisions: z.strictObject({ pollMs: count, deadlineMs: count }),
  rerunTimeoutMs: count.default(600_000),
  /** An examining session is used again this long after its last batch. */
  examinerReuseMs: count.default(EXAMINER_REUSE_MS),
  /** Whether the agent of a session may set its own goal. */
  agentSets: z.boolean().default(false),
  /** What `/goal` hands out. */
  commandPrompt: text.default(GOAL_COMMAND_PROMPT),
  /** The model every examination runs under, whatever the tenant set. */
  examinerModel: text.optional(),
})
export type GoalConfig = z.output<typeof goalConfigSchema>
export type GoalConfigInput = z.input<typeof goalConfigSchema>
