import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import {
  decodeModelCallId,
  type ModelBlock,
  type ModelCallId,
  type VisibleBlock,
} from '@omne-harness/model-contract'
import type { DispatchDocument } from '@omne-harness/model/commands'
import { encodePartRow, foldDispatch, parsePartRow, type StoredPart } from '../src/documents.ts'
import { PART_MERGE_THRESHOLD, planParts } from '../src/parts-plan.ts'
import { commandTextBytes } from '@omne-harness/sql-contract'

const TENANT = 'tenant-a'
const made = decodeModelCallId('mcall_parts')
if ('failure' in made) throw new Error('the call id of the fixture is refused')
const CALL: ModelCallId = made.ok
const VISIBLE = { toHuman: true, toModel: true } as const
const SKELETON_BYTES = 1024

type Script = Readonly<{ block: ModelBlock; pieces: readonly string[] | null }>

const blockOf = (fields: Readonly<Record<string, unknown>>): ModelBlock =>
  ({ visibility: VISIBLE, ...fields }) as unknown as ModelBlock

const cut = (text: string, at: readonly number[]): string[] => {
  const points = [...new Set(at.map(point => point % (text.length + 1)))].sort((a, b) => a - b)
  const pieces: string[] = []
  let from = 0
  for (const point of [...points, text.length]) {
    if (point > from) pieces.push(text.slice(from, point))
    from = Math.max(from, point)
  }
  return pieces
}

const wellFormed = fc
  .string({ unit: 'grapheme', maxLength: 400 })
  .filter(text => text.isWellFormed())
const cuts = fc.array(fc.nat(), { maxLength: 80 })

const textual = (kind: 'text' | 'thinking'): fc.Arbitrary<Script> =>
  fc.record({ text: wellFormed, at: fc.option(cuts, { nil: null }) }).map(({ text, at }) => ({
    block: blockOf({ kind, id: `blk_${kind}`, text }),
    pieces: at === null ? null : cut(text, at),
  }))

const call: fc.Arbitrary<Script> = fc
  .record({ value: fc.jsonValue({ maxDepth: 3 }), at: fc.option(cuts, { nil: null }) })
  .map(({ value, at }): Script => {
    const raw = JSON.stringify(value)
    const read = readJsonText(raw, {
      maxBytes: raw.length * 4 + 1,
      maxDepth: 256,
      maxItems: 100_000,
      maxMembers: 100_000,
      maxStringLength: raw.length + 1,
      maxNumberLength: raw.length + 1,
    })
    if (read.kind !== 'ok') throw new Error('the generated arguments do not read')
    return {
      block: blockOf({
        kind: 'tool_call',
        id: 'blk_call',
        callId: 'call_1',
        name: 'Files',
        arguments: read.value,
      }),
      pieces: at === null ? null : cut(raw, at),
    }
  })

const unparsed: fc.Arbitrary<Script> = fc
  .record({ raw: wellFormed, at: fc.option(cuts, { nil: null }) })
  .map(({ raw, at }) => ({
    block: blockOf({
      kind: 'tool_call_unparsed',
      id: 'blk_unparsed',
      callId: 'call_2',
      name: 'Files',
      raw,
    }),
    pieces: at === null ? null : cut(raw, at),
  }))

const state: fc.Arbitrary<Script> = wellFormed.map(value => ({
  block: blockOf({
    kind: 'reasoning_state',
    id: 'blk_state',
    payload: { kind: 'object', entries: [{ key: 'data', value: { kind: 'string', value } }] },
    pairs: [],
  }),
  pieces: null,
}))

const scripts = fc.array(fc.oneof(textual('text'), textual('thinking'), call, unparsed, state), {
  minLength: 1,
  maxLength: 4,
})

/** Every state the blocks of one dispatch pass through: each block appears, grows by its pieces and is sealed. */
function historyOf(list: readonly Script[], order: readonly number[]): VisibleBlock[][] {
  const progress = list.map(() => -1)
  const states: VisibleBlock[][] = []
  const shown = (): VisibleBlock[] =>
    list.flatMap((script, index): VisibleBlock[] => {
      const at = progress[index] ?? -1
      if (at < 0) return []
      const pieces = script.pieces
      const total = pieces === null ? 0 : pieces.length + 1
      if (pieces === null || at >= total)
        return [{ kind: 'sealed', index: String(index), block: script.block }]
      const { block } = script
      const growing = { kind: 'growing', index: String(index), mode: 'append' } as const
      const value = pieces.slice(0, at).join('')
      return [
        block.kind === 'tool_call' || block.kind === 'tool_call_unparsed'
          ? { ...growing, content: 'tool-arguments', tool: block.name, value }
          : { ...growing, content: block.kind === 'thinking' ? 'thinking' : 'text', value },
      ]
    })
  const done = (index: number) => {
    const pieces = list[index]?.pieces ?? null
    return (progress[index] ?? -1) >= (pieces === null ? 0 : pieces.length + 1)
  }
  for (let turn = 0; list.some((_, index) => !done(index)); turn += 1) {
    const open = list.map((_, index) => index).filter(index => !done(index))
    const first = open.find(index => (progress[index] ?? -1) < 0)
    const started = open.filter(index => (progress[index] ?? -1) >= 0)
    const pick = order[turn % Math.max(order.length, 1)] ?? 0
    const index =
      started.length === 0 || (first !== undefined && pick % 3 === 0)
        ? (first ?? started[0])
        : started[pick % started.length]
    if (index === undefined) break
    progress[index] = (progress[index] ?? -1) + 1
    states.push(shown())
  }
  return states
}

const dispatchOf = (blocks: readonly VisibleBlock[]) => [{ blocks } as unknown as DispatchDocument]

const through = (part: StoredPart): StoredPart => {
  const row = encodePartRow(TENANT, CALL, part)
  if ('failure' in row) throw new Error(`a part does not encode: ${row.failure.reason}`)
  return parsePartRow(row.ok, { tenant: TENANT, call: CALL })
}
const keyOf = (part: StoredPart) => `${part.seq}:${part.position}:${part.part}`
const ordered = (rows: Iterable<StoredPart>) =>
  [...rows].sort(
    (left, right) =>
      left.seq - right.seq || left.position - right.position || left.part - right.part,
  )

type Walk = Readonly<{ written: number; rewritten: number; sealedOver: number }>

/** Applies the plan of every state in turn to a store of encoded rows, checking each write on the way. */
function walk(states: readonly VisibleBlock[][], bytes: number): Walk {
  const store = new Map<string, StoredPart>()
  let before: VisibleBlock[] = []
  let written = 0
  let rewritten = 0
  let sealedOver = 0
  for (const next of states) {
    const plan = planParts(ordered(store.values()), dispatchOf(before), dispatchOf(next), bytes)
    for (const part of plan.remove) {
      expect(store.delete(keyOf(part))).toBe(true)
      if (part.kind === 'append') rewritten += part.delta.length
    }
    for (const part of plan.insert) {
      expect(store.has(keyOf(part))).toBe(false)
      if (part.kind === 'append') {
        expect(commandTextBytes(part.delta)).toBeLessThanOrEqual(bytes)
        written += part.delta.length
      } else {
        const row = encodePartRow(TENANT, CALL, part)
        if ('failure' in row) throw new Error('a part does not encode')
        expect(String(row.ok['payload']).length).toBeLessThanOrEqual(SKELETON_BYTES)
      }
      store.set(keyOf(part), through(part))
    }
    next.forEach((block, position) => {
      const prior = before[position]
      const grown = prior?.kind === 'growing' && block.kind === 'sealed'
      const mine = plan.insert.filter(part => part.position === position)
      if (grown && mine.length === 1 && mine[0]?.kind === 'seal') sealedOver += 1
    })
    expect(foldDispatch(ordered(store.values()))).toEqual(next)
    before = next
  }
  return { written, rewritten, sealedOver }
}

const RUNS = { seed: 20261217, numRuns: 300 }
const budgets = fc.constantFrom(16, 64, 1024)

describe('the stored parts of the blocks of a dispatch', () => {
  it('read back as the blocks that were written, however the content was cut and batched, no part above the budget (MD-85)', () => {
    fc.assert(
      fc.property(scripts, fc.array(fc.nat(), { maxLength: 40 }), budgets, (list, order, bytes) => {
        walk(historyOf(list, order), bytes)
      }),
      RUNS,
    )
  })

  it('seal a block that grew with one small row, leaving the content rows as they are', () => {
    fc.assert(
      fc.property(scripts, fc.array(fc.nat(), { maxLength: 40 }), budgets, (list, order, bytes) => {
        const grown = list.filter(script => script.pieces !== null).length
        expect(walk(historyOf(list, order), bytes).sealedOver).toBe(grown)
      }),
      RUNS,
    )
  })

  it('write the content of a block that arrives sealed in parts of the budget, then its seal', () => {
    const payload = { kind: 'number', lexeme: '1'.repeat(1000) }
    const block = blockOf({ kind: 'reasoning_state', id: 'blk_s', payload, pairs: [] })
    const sealed: VisibleBlock = { kind: 'sealed', index: '0', block }
    const plan = planParts([], [], dispatchOf([sealed]), 102)
    expect(plan.insert.map(part => part.kind)).toEqual([...Array(10).fill('append'), 'seal'])
    expect(plan.insert.at(-1)).toMatchObject({
      head: { kind: 'reasoning_state', payload: null },
      content: { field: 'payload', length: 1000 },
    })
    expect(foldDispatch(plan.insert.map(through))).toEqual([sealed])
  })

  it('merges the small parts at the end of a growing block once there are many, and writes no full part again', () => {
    const bytes = 64
    const states: VisibleBlock[][] = []
    let value = ''
    for (let step = 0; step < PART_MERGE_THRESHOLD * 20; step += 1) {
      value += 'ab'
      states.push([{ kind: 'growing', index: '0', mode: 'append', content: 'text', value }])
    }
    const { written, rewritten } = walk(states, bytes)
    expect(rewritten).toBeLessThanOrEqual(value.length * 2)
    expect(written).toBeLessThanOrEqual(value.length * 3)
  })

  it('merges the small parts of each growing block on its own, and seals one over its small parts', () => {
    const states: VisibleBlock[][] = []
    let first = ''
    let second = ''
    for (let step = 0; step < PART_MERGE_THRESHOLD * 3; step += 1) {
      first += 'ab'
      second += 'cd'
      states.push([
        { kind: 'growing', index: '0', mode: 'append', content: 'text', value: first },
        { kind: 'growing', index: '1', mode: 'append', content: 'text', value: second },
      ])
    }
    for (let step = 0; step < PART_MERGE_THRESHOLD - 1; step += 1) {
      first += 'ab'
      states.push([
        { kind: 'growing', index: '0', mode: 'append', content: 'text', value: first },
        { kind: 'growing', index: '1', mode: 'append', content: 'text', value: second },
      ])
    }
    states.push([
      { kind: 'sealed', index: '0', block: blockOf({ kind: 'text', id: 'blk_0', text: first }) },
      { kind: 'growing', index: '1', mode: 'append', content: 'text', value: `${second}cd` },
    ])
    expect(walk(states, 64).sealedOver).toBe(1)
  })

  it('never writes again a part of at least half the budget', () => {
    const bytes = 64
    let half = 'x'
    while (commandTextBytes(`${half}x`) * 2 <= bytes) half += 'x'
    expect(commandTextBytes(half) * 2).toBe(bytes)
    const states: VisibleBlock[][] = []
    let value = half
    const steps = PART_MERGE_THRESHOLD * 3
    states.push([{ kind: 'growing', index: '0', mode: 'append', content: 'text', value }])
    for (let step = 0; step < steps; step += 1) {
      value += 'ab'
      states.push([{ kind: 'growing', index: '0', mode: 'append', content: 'text', value }])
    }
    expect(walk(states, bytes).rewritten).toBeLessThanOrEqual(steps * 2)
  })

  it('keeps one replace row for a block whose value is replaced', () => {
    let stored: StoredPart[] = []
    let before: VisibleBlock[] = []
    for (const value of ['one', 'two', 'three']) {
      const next: VisibleBlock[] = [
        { kind: 'growing', index: '0', mode: 'replace', content: 'text', value },
      ]
      const plan = planParts(stored, dispatchOf(before), dispatchOf(next), 64)
      stored = [...stored.filter(part => !plan.remove.includes(part)), ...plan.insert.map(through)]
      before = next
    }
    expect(stored.filter(part => part.kind === 'replace')).toHaveLength(1)
    expect(foldDispatch(ordered(stored))).toEqual(before)
  })

  it('refuses a seal whose stored content is not the content it names', () => {
    const block = blockOf({ kind: 'text', id: 'blk_t', text: 'the content' })
    const sealed: VisibleBlock = { kind: 'sealed', index: '0', block }
    const rows = planParts([], [], dispatchOf([sealed]), 64).insert.map(through)
    const [content, seal] = rows
    if (content?.kind !== 'append' || seal === undefined) throw new Error('two rows are planned')
    expect(() => foldDispatch([{ ...content, delta: 'the c0ntent' }, seal])).toThrow(
      /content-digest/,
    )
    expect(() => foldDispatch([{ ...content, delta: 'the content!' }, seal])).toThrow(
      /content-length/,
    )
    expect(() => foldDispatch([content])).toThrow(/unsealed/)
  })
})
