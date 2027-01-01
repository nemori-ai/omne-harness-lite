import { expect, it } from 'vitest'
import {
  DEFAULT_RELEASE_DETAIL_POLICY,
  judgeReleaseDescription,
} from '@omne-harness/tool-contract/provider'
import type { ArgumentsOf } from '../src/protocol.ts'
import { describeOpen } from '../src/release.ts'
import { author } from './world.ts'

const describes = (params: ArgumentsOf<'open'>['params']) =>
  describeOpen({
    principal: null,
    tenant: {} as never,
    arguments: { command: 'open', params } as never,
    signal: new AbortController().signal,
  })

it('the card of opening says why, each ask that would stand at once, and what comes with it', async () => {
  const { title, rows } = await describes({ why: '要做好几天。', asks: ['首页快', '写说明'] })
  expect(title).toBe('给这段对话开「长程」，先记下 2 条')
  expect(rows).toEqual([
    { label: '为什么', value: '要做好几天。' },
    { label: '先记下', value: ['首页快', '写说明'] },
    { label: '开了以后', value: expect.arrayContaining(['开了不能关']) },
  ])
})

it('names what would hold throughout apart from what is to be done', async () => {
  const { title, rows } = await describes({ why: '久', asks: ['修单子'], rules: ['每单留一句'] })
  expect(title).toBe('给这段对话开「长程」，先记下 2 条')
  expect(rows).toContainEqual({ label: '一直要守', value: ['每单留一句'] })
})

it('the longest call still fits the card, and no ask is left out of it', async () => {
  const described = await describes({
    why: '长'.repeat(500),
    asks: Array.from({ length: 50 }, (_, no) => `${String(no)}${'长'.repeat(1_990)}`),
    rules: Array.from({ length: 20 }, (_, no) => `${String(no)}${'长'.repeat(1_990)}`),
  })
  const judged = judgeReleaseDescription(described, undefined, DEFAULT_RELEASE_DETAIL_POLICY)
  if ('failure' in judged) throw new Error(judged.failure)
  const shown = judged.ok.rows.filter(({ label }) => label.startsWith('先记下'))
  expect(shown.flatMap(({ value }) => value)).toHaveLength(50)
  const held = judged.ok.rows.filter(({ label }) => label.startsWith('一直要守'))
  expect(held.flatMap(({ value }) => value)).toHaveLength(20)
})

it('only opening is described: the rest asks nobody', () => {
  const described = author().registration.operations.map(
    ([name, { describeRelease }]) => [name, describeRelease !== null] as const,
  )
  expect(described.filter(([, is]) => is)).toEqual([['open', true]])
})
