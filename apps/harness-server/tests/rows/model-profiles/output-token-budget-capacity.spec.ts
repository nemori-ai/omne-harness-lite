import { expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { BYTES_PER_OUTPUT_TOKEN } from '@omne-harness/model-contract'
import { REPLY_CAPACITY_BYTES } from '../../../src/reply-limits.ts'
import { outputTokenBudgetFor } from '../../../src/rows/model-profiles/output-token-budget-block.ts'

function contextWithOutput(provided: string): Context {
  const session = {
    work: {
      readModelSelection: async () => ({
        ok: { selection: { name: 'vendor/wide-model' }, source: 'session' },
      }),
    },
  }
  const profiles = {
    resolve: async () => ({
      ok: { kind: 'resolved', profile: { definition: { context: { output: { provided } } } } },
    }),
  }
  return {
    intercept: () => ({ get: () => session }),
    get: () => profiles,
  } as unknown as Context
}

const access = { tenant: 'tenant', principal: 'principal' } as never

it('tells the model the capacity as its budget when its profile allows a larger reply', async () => {
  const capacityTokens = REPLY_CAPACITY_BYTES / BYTES_PER_OUTPUT_TOKEN
  expect(await outputTokenBudgetFor(contextWithOutput(String(capacityTokens * 2)), access)).toEqual(
    { tokens: capacityTokens },
  )
})

it('tells the model the output limit of its profile when the reply fits the capacity', async () => {
  expect(await outputTokenBudgetFor(contextWithOutput('32768'), access)).toEqual({
    tokens: 32_768,
  })
})
