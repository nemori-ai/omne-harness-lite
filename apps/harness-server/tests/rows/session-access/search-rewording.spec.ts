import type { Context } from '@deepseek-ai/cordis'
import type { Asked } from '@omne-harness/model-tools'
import { afterEach, expect, it, vi } from 'vitest'
import { modelToolsHolder } from '../../../src/rows/model-tools/holder.ts'
import {
  searchRewording,
  searchRewordingConfig,
} from '../../../src/rows/session-access/search-rewording.ts'

const languages = ['Chinese', 'English', 'French'] as const
const asking = { principal: 'p' as never, tenant: 't' as never, text: '邮箱', languages }

function asker(answer: Asked) {
  const ask = vi.fn(async (_command: string, _input: unknown, _waitMs: number) => answer)
  const made = vi.fn((_source: unknown, _identity: unknown) => ({ ask }))
  const warned = vi.fn()
  const work = { forTenant: (tenant: unknown) => (tenant === 't' ? 'the work' : undefined) }
  const get = () => work
  const ctx = { logger: () => ({ warn: warned }), get } as unknown as Context
  Object.assign(ctx, { root: ctx })
  modelToolsHolder(ctx).asking = { asker: made } as never
  return { ctx, ask, made, warned }
}
const done = (words: unknown, message = 'An email.'): Asked => ({
  kind: 'done',
  value: { reply: JSON.stringify({ by_language: [{ language: 'English', words, message }] }) },
})
const email = { words: ['email'], said: ['An email.'] }
afterEach(() => vi.restoreAllMocks())

it('asks the model the deployment names, within its numbers, for the tenant', async () => {
  const { ctx, ask, made } = asker(done(['email', 'opt-in', 'form']))
  const config = searchRewordingConfig.parse({ model: 'a/b', waitMs: 5, languages: 2, words: 2 })
  expect(await searchRewording(ctx, config)!.reword(asking)).toEqual({
    words: ['email', 'opt-in'],
    said: ['An email.'],
  })
  expect(made.mock.calls[0]![0]).toMatchObject({ principal: 'the work', tenant: 't' })
  const [command, input, waitMs] = ask.mock.calls[0]!
  expect([command, waitMs]).toEqual(['chat', 5])
  expect(input).toMatchObject({ model: 'a/b', maxOutputTokens: 4000, reasoningEffort: 'low' })
  expect(JSON.parse((input as { prompt: string }).prompt)).toEqual({
    languages: ['Chinese', 'English'],
    looked_for: '邮箱',
  })
})

it('has no words from a model the tenant cannot use, and says so to the operator only', async () => {
  const { ctx, warned } = asker({ kind: 'refused', why: 'no such model' })
  const rewording = searchRewording(ctx, searchRewordingConfig.parse(undefined))!
  expect(await rewording.reword(asking)).toEqual({ words: [], said: [] })
  expect(warned).toHaveBeenCalledOnce()
})

it('names no effort where the deployment has none for its model', async () => {
  const { ctx, ask } = asker(done(['email']))
  const config = searchRewordingConfig.parse({ model: 'a/b', effort: null })
  expect(await searchRewording(ctx, config)!.reword(asking)).toEqual(email)
  expect(ask.mock.calls[0]![1]).not.toHaveProperty('reasoningEffort')
})

it.each([
  { kind: 'unavailable', why: 'slow' },
  { kind: 'unknown' },
  { kind: 'done', value: { reply: '' } },
  { kind: 'done', value: { reply: '{"by_language":[{"wor' } },
] satisfies Asked[])('cannot tell them when the call ends as %j', async answer => {
  const { ctx } = asker(answer)
  const rewording = searchRewording(ctx, searchRewordingConfig.parse({}))!
  expect(await rewording.reword(asking)).toBeNull()
})

it('cannot tell them where no work may be done for the tenant', async () => {
  const { ctx, made } = asker(done(['email']))
  const rewording = searchRewording(ctx, searchRewordingConfig.parse({}))!
  expect(await rewording.reword({ ...asking, tenant: 'other' as never })).toBeNull()
  expect(made).not.toHaveBeenCalled()
})

it('asks nobody where the deployment turned it off, or no model tools stand', () => {
  const { ctx } = asker(done([]))
  expect(searchRewording(ctx, searchRewordingConfig.parse(null))).toBeUndefined()
  modelToolsHolder(ctx).asking = null
  expect(searchRewording(ctx, searchRewordingConfig.parse({}))).toBeUndefined()
  expect(searchRewordingConfig.safeParse({ model: '', words: 0 }).success).toBe(false)
})
