import { describe, expect, it } from 'vitest'
import {
  defaultResultPolicy,
  defineToolOperation,
  isToolBrief,
  judgeCommittedToolResult,
  projectToolResult,
  renderToolResult,
} from '@omne-harness/tool-contract/provider'
import {
  ordinaryAuthor,
  ordinaryReturns,
  parameters,
  result,
  structuredAuthor,
  text,
  textFactory,
} from './tool-values.ts'

const base = result([text('t', 'x')])
const TAKEN = ['12 条都过', 'x'.repeat(40), '😀'.repeat(40)]
const DROPPED = [
  '',
  '  ',
  'x'.repeat(41),
  '😀'.repeat(41),
  'a\nb',
  'a\u0000',
  '\u0085',
  '\ud800',
  7,
  null,
  {},
]

const judges = {
  rendered: (value: object) => defaultResultPolicy.judgeResult(value as never),
  committed: (value: object) => judgeCommittedToolResult(defaultResultPolicy, value),
}

describe.each(Object.entries(judges))('the brief of a %s result', (_, judge) => {
  it.each(TAKEN)('is kept: %j', brief => {
    expect(isToolBrief(brief)).toBe(true)
    expect(judge({ ...base, brief })).toEqual({ ok: { ...base, brief } })
  })

  it.each(DROPPED)('is dropped, and the result stands: %j', brief => {
    expect(isToolBrief(brief)).toBe(false)
    const judged = judge({ ...base, brief })
    expect(judged).toEqual({ ok: base })
    expect('ok' in judged && Object.hasOwn(judged.ok, 'brief')).toBe(false)
  })

  it('may be absent, as in a result kept before there was one', () => {
    expect(judge(base)).toEqual({ ok: base })
  })
})

describe('the brief an author gives', () => {
  const ordinary = (brief: () => unknown) =>
    renderToolResult(1, { ...ordinaryAuthor(), brief } as never, textFactory, defaultResultPolicy)
  const plain = { ok: result([text('rendered', '1')]) }

  it('goes with a result of text', () => {
    expect(ordinary(() => '3 处')).toEqual({ ok: { ...plain.ok, brief: '3 处' } })
  })

  it.each<[string, () => unknown]>([
    ['is none', () => undefined],
    ['is too long', () => 'x'.repeat(41)],
    ['is no text', () => 7],
    [
      'cannot be made',
      () => {
        throw new Error('no brief')
      },
    ],
  ])('leaves the result as it is without one when it %s', (_, brief) => {
    expect(ordinary(brief)).toEqual(plain)
  })

  it.each([
    ['3 处', { ...base, brief: '3 处' }],
    ['x'.repeat(41), base],
  ])('goes with a result of blocks, or is dropped: %j', (brief, given) => {
    expect(
      renderToolResult(
        { ...base, brief } as never,
        structuredAuthor(),
        textFactory,
        defaultResultPolicy,
      ),
    ).toEqual({ ok: given })
  })

  it('is taken where a tool is defined', () => {
    const defined = defineToolOperation({
      parameters: { kind: 'declared', value: parameters() },
      returns: ordinaryReturns,
      author: { ...ordinaryAuthor(), brief: () => '3 处' },
    })
    expect(defined).toHaveProperty('ok')
  })
})

it('is not in what the model is given of a result', () => {
  expect(projectToolResult({ ...base, brief: '3 处' }, [])).toEqual(projectToolResult(base, []))
})
