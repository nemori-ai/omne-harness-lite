import { describe, expect, it } from 'vitest'
import { declarationDigest } from '@omne-harness/runtime-context-contract'
import {
  BYTES_PER_OUTPUT_TOKEN,
  OUTPUT_TOKEN_BUDGET_KEY,
  outputCapOf,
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

  it('is the reply capacity as a number of tokens when the reply the profile allows is above it', () => {
    expect(BYTES_PER_OUTPUT_TOKEN).toBe(8)
    expect(outputTokenBudgetOf(limit('32768'), 32_768 * 8)).toEqual({ tokens: 32_768 })
    expect(outputTokenBudgetOf(limit('32768'), 32_768 * 8 - 1)).toEqual({ tokens: 32_767 })
    expect(outputTokenBudgetOf(limit('524288'), 1024 * 1024)).toEqual({ tokens: 131_072 })
    expect(outputTokenBudgetOf(limit('100'), 3)).toEqual({ tokens: 1 })
    expect(outputCapOf(limit('32768'), 32_768 * 8)).toBeNull()
    expect(outputCapOf(limit('32768'), undefined)).toBeNull()
    expect(outputCapOf(limit('524288'), 1024 * 1024)).toBe(131_072)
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
