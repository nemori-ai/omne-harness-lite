import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import type { ActionReviews } from '@omne-harness/guardian-contract'
import * as cordis from '../src/cordis.ts'

it('names one service, there for as long as whoever provides it', async () => {
  expect(Object.keys(cordis).toSorted()).toEqual(['GuardianService', 'guardianKey'])
  const review: ActionReviews['review'] = async () => ({
    kind: 'reviewing',
    settled: Promise.resolve(),
  })
  class Provided extends cordis.GuardianService {
    readonly review = review
  }
  const ctx = new Context()
  const fiber = ctx.plugin(Provided)
  await fiber.await()
  const answer = await ctx.get(cordis.guardianKey)?.review({} as Parameters<typeof review>[0])
  expect(answer?.kind).toBe('reviewing')
  await fiber.dispose()
  expect(ctx.get(cordis.guardianKey, false)).toBeUndefined()
})
