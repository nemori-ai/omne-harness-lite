import type { JsonValue } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'
import { relate, wireBlocks, type WireBlocks } from '../src/wire-prefix.ts'

type Plain = null | boolean | number | string | readonly Plain[] | { readonly [key: string]: Plain }

function json(value: Plain): JsonValue {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: String(value) }
  if (typeof value === 'string') return { kind: 'string', value }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(json) }
  return {
    kind: 'object',
    entries: Object.entries(value).map(([key, member]) => ({ key, value: json(member) })),
  }
}

function blocksOf(body: Plain, systemMessages = 0): WireBlocks {
  const wire = wireBlocks(json(body), systemMessages)
  if (wire === null) throw new Error('the body has no conversation')
  return wire
}

const known = (wire: WireBlocks) => ({ kind: 'known' as const, prefix: wire.summary, sentAt: null })
const part = (text: string, mark?: Plain) => ({
  type: 'text',
  text,
  ...(mark === undefined ? {} : { cache_control: mark }),
})
const EPHEMERAL = { type: 'ephemeral' }
const tool = { name: 'lookup', input_schema: { type: 'object' } }

describe('the blocks of a request body', () => {
  it('has a fingerprint that stays the same from one release to the next', () => {
    // A fingerprint is kept with the dispatch and compared with by a later one, maybe of a later release.
    const wire = blocksOf({
      tools: [tool],
      system: [part('be brief', EPHEMERAL)],
      messages: [{ role: 'user', content: [part('one'), part('two', EPHEMERAL)] }],
    })
    expect(wire.summary).toEqual({
      blocks: 4,
      whole: '6cce2fb91837d7c63accd1ecf6fb1a2782b49c300137f1089e185306637a81e2',
      tools: {
        blocks: 1,
        digest: 'd0b492cf4c260e7497930657fa99765bc1d3608fa545464c0eee8e109e458645',
      },
      system: { blocks: 2, digest: wire.digestAt(2) },
      marks: [
        { at: 2, digest: wire.digestAt(2), lifetime: '300' },
        { at: 4, digest: wire.digestAt(4), lifetime: '300' },
      ],
      bytes: String(
        [
          '{"input_schema":{"type":"object"},"name":"lookup"}',
          '{"text":"be brief","type":"text"}',
          '{"role":"user"}\n{"text":"one","type":"text"}',
          '{"role":"user"}\n{"text":"two","type":"text"}',
        ].reduce((sum, text) => sum + Buffer.byteLength(text), 0),
      ),
    })
  })

  it('answers a digest and a byte count only for a count of blocks the request has', () => {
    const wire = blocksOf({ messages: [{ role: 'user', content: [part('one'), part('two')] }] })
    expect(wire.digestAt(0)).not.toBeNull()
    expect(wire.digestAt(2)).toBe(wire.summary.whole)
    for (const outside of [-1, 1.5, 3]) {
      expect(wire.digestAt(outside), String(outside)).toBeNull()
      expect(wire.bytesAt(outside), String(outside)).toBeNull()
    }
    expect(wire.bytesAt(0)).toBe('0')
  })

  it('reads the lifetime of a mark from its ttl', () => {
    const lifetimeOf = (mark: Plain) =>
      blocksOf({ messages: [{ role: 'user', content: [part('one', mark)] }] }).summary.marks[0]
        ?.lifetime
    expect(lifetimeOf(EPHEMERAL)).toBe('300')
    expect(lifetimeOf({ ...EPHEMERAL, ttl: '5m' })).toBe('300')
    expect(lifetimeOf({ ...EPHEMERAL, ttl: '50m' })).toBe('3000')
    expect(lifetimeOf({ ...EPHEMERAL, ttl: '1h' })).toBe('3600')
    for (const unread of ['x5m', '5mx', '0m', '5s', 300])
      expect(lifetimeOf({ ...EPHEMERAL, ttl: unread }), String(unread)).toBeNull()
  })

  it('marks the last part of a message that carries the mark itself', () => {
    const wire = blocksOf({
      messages: [
        {
          role: 'user',
          content: [part('one'), part('two'), part('three')],
          cache_control: EPHEMERAL,
        },
      ],
    })
    expect(wire.summary.marks).toEqual([{ at: 3, digest: wire.summary.whole, lifetime: '300' }])
  })

  it('tells two messages with the same parts apart by what the message says besides them', () => {
    const user = blocksOf({ messages: [{ role: 'user', content: [part('one')] }] })
    const assistant = blocksOf({ messages: [{ role: 'assistant', content: [part('one')] }] })
    expect(user.summary.whole).not.toBe(assistant.summary.whole)
  })

  it('counts the instructions and the messages said to carry them as the system, and the rest as history, whatever their role', () => {
    const conversation = {
      tools: [tool],
      messages: [
        { role: 'system', content: 'be brief' },
        { role: 'system', content: 'a reminder' },
        { role: 'user', content: 'hello' },
      ],
    }
    for (const [systemMessages, system] of [
      [0, 1],
      [1, 2],
    ] as const) {
      const { summary } = blocksOf(conversation, systemMessages)
      expect([summary.tools.blocks, summary.system.blocks, summary.blocks]).toEqual([1, system, 4])
    }
    const responses = blocksOf({
      instructions: 'be brief',
      input: [
        { type: 'function_call_output', output: 'x' },
        { role: 'user', content: 'hi' },
      ],
    })
    expect([responses.summary.system.blocks, responses.summary.blocks]).toEqual([1, 3])
    const onlySystem = blocksOf({ messages: [{ role: 'system', content: 'be brief' }] }, 1)
    expect([onlySystem.summary.system.blocks, onlySystem.summary.blocks]).toEqual([1, 1])
  })

  it('has no blocks for a body that carries no conversation', () => {
    expect(wireBlocks(json({ messages: 'none' }), 0)).toBeNull()
  })
})

describe('where a request leaves the one it continues', () => {
  const SYSTEM = [part('be brief', EPHEMERAL)]
  const ask = (text: string, mark?: Plain) => ({ role: 'user', content: [part(text, mark)] })
  const answer = (text: string) => ({ role: 'assistant', content: [part(text)] })

  it('is after the last mark of the history that the request still begins with', () => {
    const before = blocksOf({
      system: SYSTEM,
      messages: [
        ask('one'),
        answer('a'),
        ask('two', EPHEMERAL),
        answer('b'),
        ask('three', EPHEMERAL),
      ],
    })
    const after = blocksOf({
      system: SYSTEM,
      messages: [ask('one'), answer('a'), ask('two'), answer('changed'), ask('three')],
    })
    expect(relate(known(before), after)).toEqual({
      kind: 'diverges',
      layer: 'history',
      kept: 4,
      keptBytes: after.bytesAt(4),
    })
  })

  it('is at the end of the system when no mark of the history holds', () => {
    const before = blocksOf({ system: SYSTEM, messages: [ask('one', EPHEMERAL)] })
    const after = blocksOf({ system: SYSTEM, messages: [ask('changed')] })
    expect(relate(known(before), after)).toEqual({
      kind: 'diverges',
      layer: 'history',
      kept: 1,
      keptBytes: after.bytesAt(1),
    })
  })
})
