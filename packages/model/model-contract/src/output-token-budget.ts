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

export function outputTokenBudgetOf(context: Pick<ContextLimits, 'output'>): OutputTokenBudget {
  return { tokens: Number(context.output.provided) }
}
