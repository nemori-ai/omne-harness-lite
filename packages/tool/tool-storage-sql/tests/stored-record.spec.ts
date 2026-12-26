import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { LedgerRecord } from '@omne-harness/tool'
import { isLasting } from '@omne-harness/canonical-json/record'
import { toJson } from '../src/json.ts'
import { bytesOfRecord, stored } from '../src/stored-record.ts'

const record = (value: unknown): LedgerRecord => ({ kind: 'host', host: { key: 'k', value } })
const throughJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

describe('the record as the ledger keeps it', () => {
  it.each<readonly [string, unknown]>([
    ['a negative zero', [-0]],
    ['numbers JSON lacks', { a: Number.NaN, b: [Number.POSITIVE_INFINITY] }],
    ['members and items without a value', { a: undefined, b: [undefined, () => 1], c: () => 1 }],
    ['a value that writes itself', { at: new Date(0), own: { toJSON: () => ({ told: [1] }) } }],
    ['text beyond ASCII', { é: '\u{1f600}', lone: '\ud800' }],
  ])('is what JSON would read back, frozen through: %s', (_name, value) => {
    const kept = stored(record(value))
    expect(JSON.stringify(kept)).toBe(JSON.stringify(throughJson(record(value))))
    expect(kept).toEqual(throughJson(record(value)))
    expect(isLasting(kept)).toBe(true)
  })

  it('is so for any JSON value, and its bytes are those of its text', () => {
    fc.assert(
      fc.property(fc.jsonValue({ noUnicodeString: false, maxDepth: 4 }), value => {
        const kept = stored(record(value))
        expect(kept).toEqual(throughJson(record(value)))
        expect(isLasting(kept)).toBe(true)
        expect(bytesOfRecord(kept)).toBe(Buffer.byteLength(JSON.stringify(kept), 'utf8'))
      }),
    )
  })

  it.each(['{"a":1,"__proto__":{"x":1}}', '{"__proto__":2,"constructor":null}'])(
    'keeps a key named __proto__ a key, and lends nothing from it: %s',
    text => {
      const value = JSON.parse(text) as Record<string, unknown>
      const kept = stored(record(value)) as Extract<LedgerRecord, { kind: 'host' }>
      const held = (kept.host as unknown as { value: Record<string, unknown> }).value
      for (const copy of [held, toJson(value) as Record<string, unknown>]) {
        expect(JSON.stringify(copy)).toBe(text)
        expect(copy['x']).toBeUndefined()
      }
    },
  )

  it('refuses what JSON cannot write', () => {
    expect(() => stored(record(1n))).toThrow('Do not know how to serialize a BigInt')
    expect(() => stored(undefined as unknown as LedgerRecord)).toThrow('is not JSON')
  })
})
