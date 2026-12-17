import { describe, expect, it } from 'vitest'
import { declarationDigest } from '@omne-harness/runtime-context-contract'
import {
  OUTPUT_TOKEN_BUDGET_KEY,
  outputTokenBudgetBindings,
  outputTokenBudgetDescriptor,
  outputTokenBudgetOf,
  outputTokenBudgetSchema,
} from '../src/index.ts'

const limit = (provided: string) => ({ output: { provided, upstream: [] } })

describe('the output token budget Model publishes as runtime data', () => {
  it('is the output limit of the profile, as a number of tokens', () => {
    expect(outputTokenBudgetOf(limit('32768'))).toEqual({ tokens: 32_768 })
    expect(outputTokenBudgetOf(limit('524288'))).toEqual({ tokens: 524_288 })
  })

  it('takes a whole positive number of tokens and nothing beside it', () => {
    expect(outputTokenBudgetSchema.safeParse({ tokens: 128_000 }).success).toBe(true)
    for (const wrong of [
      { tokens: 0 },
      { tokens: 1.5 },
      { tokens: '8' },
      {},
      { tokens: 8, more: 1 },
    ])
      expect(outputTokenBudgetSchema.safeParse(wrong).success).toBe(false)
  })

  it('is a block the model may read and no step waits for', () => {
    expect(outputTokenBudgetDescriptor).toMatchObject({
      key: OUTPUT_TOKEN_BUDGET_KEY,
      kind: 'supplied',
      consumers: ['model'],
      required: false,
    })
    expect(OUTPUT_TOKEN_BUDGET_KEY).toBe('model.output-token-budget')
    expect(outputTokenBudgetBindings.map(binding => [binding.key, binding.need.consumer])).toEqual([
      [OUTPUT_TOKEN_BUDGET_KEY, 'model'],
    ])
    expect(declarationDigest(outputTokenBudgetDescriptor)).toMatch(/^[0-9a-f]{64}$/)
  })
})
