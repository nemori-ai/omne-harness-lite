import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import { resultWithData } from '@omne-harness/tool'
import type { Adoption, ToolRenderedResult } from '@omne-harness/tool-contract'
import type { OutputCodec } from '@omne-harness/tool-contract/provider'

type Result = ToolRenderedResult<never>
const adoption: Adoption = { owner: 'tests', name: 'with-data', revision: '1', digest: 'd' }
const LONGEST = 80
const text = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))

const shown: OutputCodec<Result> = {
  adoption: { ...adoption, name: 'shown' },
  encode(value) {
    const bytes = text(value)
    return bytes.length > LONGEST ? fail({ reason: 'too-long' }) : succeed(bytes)
  },
  decode(bytes) {
    const value = JSON.parse(new TextDecoder().decode(bytes)) as Result & { content: unknown }
    return Array.isArray(value.content) ? succeed(value) : fail({ reason: 'not-shown' })
  },
}
const codec = resultWithData(shown, adoption)
const resultOf = (over: object) => ({ content: [], data: { kind: 'none' }, ...over }) as never

describe('a result with a value for a program', () => {
  it('comes back whole, though the value alone is longer than what may be shown', () => {
    const given = resultOf({ data: { kind: 'json', value: 'x'.repeat(LONGEST * 2) } })
    expect(codec.adoption).toBe(adoption)
    const saved = codec.encode(given)
    if ('failure' in saved) throw new Error(JSON.stringify(saved))
    expect(codec.decode(saved.ok)).toEqual({ ok: given })
  })

  it('is refused by the limit on what is shown, in the words of that limit', () => {
    expect(codec.encode(resultOf({ content: ['x'.repeat(LONGEST)] }))).toEqual({
      failure: { reason: 'too-long' },
    })
  })

  it.each([[null], [[]], ['a'], [{ content: [] }], [{ content: [], data: null }]])(
    'is not made of %j',
    value => {
      expect(codec.encode(value as never)).toEqual({
        failure: { reason: 'invalid-result-with-data' },
      })
    },
  )

  it.each([
    ['no JSON', new TextEncoder().encode('{')],
    ['no UTF-8', new Uint8Array([0x22, 0xff, 0x22])],
    ['a list', text([])],
    ['no message', text({ data: {} })],
    ['no value', text({ message: '{"content":[]}' })],
  ])('is not read back from %s', (_, bytes) => {
    expect(codec.decode(bytes)).toEqual({ failure: { reason: 'invalid-result-with-data' } })
  })

  it('says what is wrong with the shown part in the words of its own codec', () => {
    expect(codec.decode(text({ message: '{}', data: {} }))).toEqual({
      failure: { reason: 'not-shown' },
    })
  })
})
