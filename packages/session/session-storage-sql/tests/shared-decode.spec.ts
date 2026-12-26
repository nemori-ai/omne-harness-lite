import type { JsonValue } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { decodeValue, encodeValue } from '../src/codec.ts'
import { SharedDecoding } from '../src/shared-decode.ts'
import { TENANT_A } from './fixtures/app.ts'
import { collectGarbage } from './garbage.ts'

const tool = (name: string) => ({
  name,
  shape: {
    fields: Array.from({ length: 60 }, (_, at) => ({ at, words: `what field ${at} is for` })),
  },
})
const sent = (value: unknown): JsonValue => structuredClone(encodeValue(value))
type Session = Readonly<{ id: string; tools: readonly ReturnType<typeof tool>[] }>

describe('decoding with equal parts held once', () => {
  it('gives what the plain decoding gives, frozen through, identities and odd keys and all', () => {
    const value = {
      tenant: TENANT_A,
      ['__proto__x']: null,
      text: '#not a digest',
      empty: [[], {}],
      numbers: [0, -1.5, true, false, null],
      tools: [tool('Files'), tool('Files'), tool('Shell')],
    }
    const own = JSON.parse('{"__proto__":{"a":1},"b":"x"}') as JsonValue
    for (const each of [sent(value), own]) {
      const decoded = new SharedDecoding().decode(each)
      expect(decoded).toEqual(decodeValue(each))
      expect(JSON.stringify(encodeValue(decoded))).toBe(JSON.stringify(each))
      const open = (item: unknown): boolean =>
        typeof item === 'object' &&
        item !== null &&
        (!Object.isFrozen(item) || Object.values(item).some(open))
      expect(open(decoded)).toBe(false)
    }
  })

  it('holds the tools two sessions adopted once, and what differs apart', () => {
    const decoding = new SharedDecoding()
    const session = (id: string, last: string) =>
      decoding.decode(sent({ id, tools: [tool('Files'), tool(last)] })) as Session
    const [a, b] = [session('a', 'Shell'), session('b', 'Shell')]
    const c = session('c', 'Agents')
    expect(a).not.toBe(b)
    expect(a.tools).toBe(b.tools)
    expect(c.tools).not.toBe(a.tools)
    expect(c.tools[0]).toBe(a.tools[0])
    expect(c.tools[1]!.shape).toBe(a.tools[0]!.shape)
    expect([a.id, b.id, c.id]).toEqual(['a', 'b', 'c'])
  })

  it('does not take two parts for one when only the order of their keys differs', () => {
    const decoding = new SharedDecoding()
    const words = 'w'.repeat(1_200)
    const [a, b] = [
      { words, at: 1 },
      { at: 1, words },
    ].map(each => decoding.decode(sent(each)))
    expect(Object.keys(a as object)).toEqual(['words', 'at'])
    expect(Object.keys(b as object)).toEqual(['at', 'words'])
  })

  it('names no part any more once nobody holds it', async () => {
    const decoding = new SharedDecoding()
    let held: unknown = decoding.decode(sent({ tools: [tool('Files')] }))
    expect(decoding.size).toBeGreaterThan(0)
    await collectGarbage()
    expect(decoding.size).toBeGreaterThan(0)
    expect(held).toBeDefined()
    held = null
    for (let round = 0; round < 20 && decoding.size > 0; round += 1) {
      await collectGarbage()
      await new Promise(done => setTimeout(done, 5))
    }
    expect(decoding.size).toBe(0)
  })
})
