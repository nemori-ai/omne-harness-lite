import { describe, expect, it } from 'vitest'
import type { JsonValue } from '@omne-harness/json-text'
import { judgePart } from '@omne-harness/message'

const visibility = { toHuman: true, toModel: true }
const hidden = { toHuman: false, toModel: false }
const args: JsonValue = { kind: 'null' }
const call = {
  kind: 'tool_call',
  id: 'c1',
  visibility,
  callId: 'call_1',
  name: 'echo',
  arguments: args,
}
const incomplete = {
  kind: 'tool_call_incomplete',
  id: 'i1',
  visibility: hidden,
  callId: 'call_1',
  name: 'echo',
  partial: '{"a"',
}
const unparsed = {
  kind: 'tool_call_unparsed',
  id: 'u1',
  visibility,
  callId: 'call_1',
  name: 'echo',
  raw: '{"a":}',
}
const result = { kind: 'tool_result', id: 'r1', visibility, callId: 'call_1' }
const state = {
  kind: 'reasoning_state',
  id: 's1',
  visibility: hidden,
  payload: {
    kind: 'object',
    entries: [{ key: 'signature', value: { kind: 'string', value: 'sig' } }],
  },
  pairs: [],
}

function rejection(part: unknown): string | undefined {
  const judged = judgePart(part)
  return 'rejected' in judged ? judged.rejected : undefined
}

describe('tool_result group boundary', () => {
  const accepted = ['a', 'a'.repeat(128), '😀'.repeat(128), 'a b', 'a~b', 'a b']

  it.each(accepted)('accepts %j', value => {
    expect(judgePart({ ...result, group: value })).toEqual({
      ok: { ...result, group: value },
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
    null,
    7,
    {},
    [],
    true,
  ])('rejects %j', value => {
    expect(rejection({ ...result, group: value })).toBe('group')
  })

  it('omits an absent group key', () => {
    const judged = judgePart(result)
    expect(judged).toEqual({ ok: result })
    if (!('ok' in judged)) throw new Error('expected ok')
    expect(Object.hasOwn(judged.ok, 'group')).toBe(false)
  })
})

describe('closed optional fields', () => {
  it.each([call, incomplete, unparsed])('rejects a Stryker key on %j', part => {
    expect(rejection({ ...part, 'Stryker was here': 1 })).toBe('extra')
  })

  it('rejects a Stryker key on a reasoning state part', () => {
    expect(rejection({ ...state, 'Stryker was here': 1 })).toBe('extra')
    expect(judgePart(state)).toEqual({ ok: state })
  })
})

describe('what a result says of its call', () => {
  it.each(['failed', 'stopped', 'denied', 'background'])('keeps the outcome %s', outcome => {
    expect(judgePart({ ...result, outcome })).toEqual({ ok: { ...result, outcome } })
  })

  it('keeps that the call only read, and says nothing where nothing was written', () => {
    expect(judgePart({ ...result, readOnly: true })).toEqual({ ok: { ...result, readOnly: true } })
    const plain = judgePart(result)
    expect('ok' in plain && Object.keys(plain.ok).sort()).toEqual(Object.keys(result).sort())
  })

  it('keeps what the call came to, in one short line', () => {
    for (const brief of ['12 条都过', '字'.repeat(40), '𠮷'.repeat(40)])
      expect(judgePart({ ...result, brief })).toEqual({ ok: { ...result, brief } })
    for (const brief of ['', ' ', '字'.repeat(41), 'a\nb', '\u0085', '\ud800', 12, null])
      expect(rejection({ ...result, brief })).toBe('brief')
    expect(rejection({ ...call, brief: '12 条都过' })).toBe('extra')
  })

  it('keeps that the tool wants its result shown as a view, and nothing else said in its place', () => {
    expect(judgePart({ ...result, resultView: 'auto' })).toEqual({
      ok: { ...result, resultView: 'auto' },
    })
    for (const resultView of ['table', '', true, null])
      expect(rejection({ ...result, resultView })).toBe('resultView')
    expect(rejection({ ...call, resultView: 'auto' })).toBe('extra')
  })

  it('refuses other outcomes, and a call told not to have only read', () => {
    for (const outcome of ['completed', '', null, 1])
      expect(rejection({ ...result, outcome })).toBe('outcome')
    for (const readOnly of [false, 'true', null])
      expect(rejection({ ...result, readOnly })).toBe('readOnly')
    expect(rejection({ ...call, outcome: 'failed' })).toBe('extra')
  })
})
