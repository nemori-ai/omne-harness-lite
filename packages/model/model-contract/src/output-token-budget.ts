import type { NeedBinding, SuppliedBlockDescriptor } from '@omne-harness/runtime-context-contract'
import { z } from 'zod'
import type { ContextLimits } from './profile.ts'

export const OUTPUT_TOKEN_BUDGET_KEY = 'model.output-token-budget'

export const outputTokenBudgetSchema = z.strictObject({ tokens: z.int().positive() }).readonly()
export type OutputTokenBudget = z.infer<typeof outputTokenBudgetSchema>

export const outputTokenBudgetDescriptor = Object.freeze({
  key: OUTPUT_TOKEN_BUDGET_KEY,
  kind: 'supplied',
  schema: outputTokenBudgetSchema,
  consumers: ['model'],
  required: false,
  disclosure: 'plain',
  carriesPrevious: false,
  volatility: 'stable',
  recovery: 'persisted',
} satisfies SuppliedBlockDescriptor<typeof OUTPUT_TOKEN_BUDGET_KEY, OutputTokenBudget>)

export const outputTokenBudgetBindings = Object.freeze([
  Object.freeze({
    key: OUTPUT_TOKEN_BUDGET_KEY,
    need: Object.freeze({
      name: 'model.output-token-budget-for-model',
      shape: outputTokenBudgetSchema,
      consumer: 'model',
      purpose: 'The model is told how many tokens one reply of the selected model may hold',
      necessity: 'optional',
    }),
  } satisfies NeedBinding<typeof OUTPUT_TOKEN_BUDGET_KEY, OutputTokenBudget>),
])

// Measured, reasoning that came twice counted once: 5.31 at most over every family's recorded
// streams, 4.89 over eleven real replies of 15,000 to 33,000 tokens; the rest holds untokened summaries.
export const BYTES_PER_OUTPUT_TOKEN = 8

export function outputCapOf(
  context: Pick<ContextLimits, 'output'>,
  replyCapacityBytes: number | undefined,
): number | null {
  if (replyCapacityBytes === undefined) return null
  const allowed = Number(context.output.provided)
  return allowed * BYTES_PER_OUTPUT_TOKEN > replyCapacityBytes
    ? Math.max(1, Math.floor(replyCapacityBytes / BYTES_PER_OUTPUT_TOKEN))
    : null
}

export function outputTokenBudgetOf(
  context: Pick<ContextLimits, 'output'>,
  replyCapacityBytes?: number,
): OutputTokenBudget {
  return { tokens: outputCapOf(context, replyCapacityBytes) ?? Number(context.output.provided) }
}
