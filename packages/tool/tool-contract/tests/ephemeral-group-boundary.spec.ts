import { describe, expect, it } from 'vitest'
import type { JsonValue } from '@omne-harness/json-text'
import {
  defaultResultPolicy,
  defineToolOperation,
  renderToolResult,
} from '@omne-harness/tool-contract/provider'
import {
  adoption,
  ordinaryAuthor,
  ordinaryReturns,
  parameters,
  result,
  text,
  textFactory,
  valueSchema,
} from './tool-values.ts'

const base = () => result([text('t', 'x')])

const judgeGroup = (group: unknown) =>
  defaultResultPolicy.judgeResult({ ...base(), ephemeralGroup: group } as never)

describe('ephemeralGroup result policy boundary', () => {
  it('accepts an absent group', () => {
    expect(defaultResultPolicy.judgeResult(base())).toEqual({ ok: base() })
  })

  it.each(['a', 'a'.repeat(128), '😀'.repeat(128), 'a b', 'a~b', 'a b'])('accepts %j', group => {
    expect(judgeGroup(group)).toEqual({
      ok: { ...base(), ephemeralGroup: group },
    })
  })

  it.each([
    '',
    'a'.repeat(129),
    '😀'.repeat(129),
    '\u0000',
    '\u001f',
    '\u007f',
    '\u0085',
    '\u009f',
    7,
    null,
    {},
    [],
  ])('rejects %j', group => {
    expect('failure' in judgeGroup(group)).toBe(true)
  })
})

describe('ephemeralGroup rendering boundary', () => {
  const renderGroup = (group: unknown) =>
    renderToolResult(
      1,
      { ...ordinaryAuthor(), ephemeralGroup: () => group } as never,
      textFactory,
      defaultResultPolicy,
    )

  it('omits the key when the author returns undefined', () => {
    const rendered = renderGroup(undefined)
    expect(rendered).toEqual({ ok: result([text('rendered', '1')]) })
    if (!('ok' in rendered)) throw new Error('expected ok')
    expect(Object.hasOwn(rendered.ok, 'ephemeralGroup')).toBe(false)
  })

  it('refuses a non-string group by name', () => {
    expect(renderGroup(7)).toEqual({ failure: { reason: 'group: type' } })
    expect(renderGroup(null)).toEqual({ failure: { reason: 'group: type' } })
  })

  it('names a non-Error throw as thrown', () => {
    const rendered = renderToolResult(
      1,
      {
        ...ordinaryAuthor(),
        ephemeralGroup: () => {
          throw 42
        },
      } as never,
      textFactory,
      defaultResultPolicy,
    )
    expect(rendered).toEqual({ failure: { reason: 'group: thrown' } })
  })
})

describe('author registration optional fields', () => {
  it('accepts an ordinary program with a failure classifier', () => {
    const schema = valueSchema('listing')
    const declared = {
      kind: 'json',
      contract: adoption('listing'),
      schema: schema.identity,
      definition: parameters(['entries']),
      maxBytes: schema.maxBytes,
      external: false,
    } as const
    const program = {
      kind: 'json',
      adoption: adoption('listing'),
      schema,
      encode: () => ({ ok: { kind: 'null' } as JsonValue }),
      failure: () => undefined,
    } as const
    const defined = defineToolOperation({
      parameters: { kind: 'declared', value: parameters() },
      returns: { ...ordinaryReturns, program: declared },
      author: { ...ordinaryAuthor(), program },
    })
    expect('ok' in defined).toBe(true)
  })

  it('accepts an ordinary author with an ephemeralGroup function', () => {
    const defined = defineToolOperation({
      parameters: { kind: 'declared', value: parameters() },
      returns: ordinaryReturns,
      author: { ...ordinaryAuthor(), ephemeralGroup: () => 'browser:read:1.1' },
    })
    expect('ok' in defined).toBe(true)
  })
})
