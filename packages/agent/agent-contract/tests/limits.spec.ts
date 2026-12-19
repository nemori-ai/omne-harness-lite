// A function placed right after the value that sits on a limit is the probe: it is refused as
// executable only if the copy went past the limit, otherwise the refusal names the limit.
import { describe, expect, it } from 'vitest'
import {
  judgeAgentDefinition,
  judgeExtensionOutput,
  judgeLoopExtensions,
  type ExtensionOutputJudgeInput,
  type Subject,
} from '@omne-harness/agent-contract'

const probe = () => undefined

const definition = (extra: Record<string, unknown>) => ({
  category: 'AgentDefinition',
  type: 'master',
  summary: 'Works on what the person asks for.',
  name: 'coding',
  references: [],
  attributes: [],
  ...extra,
})

const extension = {
  name: 'format',
  position: 'before_model_call',
  power: 'observe',
  implementation: { kind: 'builtin', builtinName: 'format' },
}

const executable = { kind: 'refused', reason: 'executable' }
const malformed = { kind: 'refused', reason: 'malformed' }
const over = (detail: string) => ({ kind: 'refused', reason: 'over-limit', detail })
const TEXT = over('a text of more than 10000 characters')
const DEPTH = over('nested deeper than 20 levels')
const VALUES = over('more than 50000 values')
const MEMBERS = over('an object of more than 80 members')
const BYTES = over('more than 100000 bytes')

function nested(wrappers: number, leaf: unknown): unknown {
  let value = leaf
  for (let level = 0; level < wrappers; level += 1) value = { k: value }
  return value
}

describe('the declaration limits of a definition', () => {
  it('accepts a string of exactly 10000 units and refuses one of 10001, naming the limit', async () => {
    expect(await judgeAgentDefinition(definition({ name: 'a'.repeat(10_000) }))).toMatchObject({
      kind: 'accepted',
    })
    expect(await judgeAgentDefinition(definition({ name: 'a'.repeat(10_001) }))).toEqual(TEXT)
  })

  it('stops at a string of 10001 units before it reaches what follows, and goes past one of 10000', async () => {
    expect(
      await judgeAgentDefinition(definition({ extra: 'a'.repeat(10_000), run: probe })),
    ).toEqual(executable)
    expect(
      await judgeAgentDefinition(definition({ extra: 'a'.repeat(10_001), run: probe })),
    ).toEqual(TEXT)
  })

  it('stops at a value deeper than 20 levels and goes past a value on level 20', async () => {
    expect(await judgeAgentDefinition(definition({ extra: nested(19, probe) }))).toEqual(executable)
    expect(await judgeAgentDefinition(definition({ extra: nested(20, probe) }))).toEqual(DEPTH)
  })

  it('stops at the 50001st JSON value and goes past the 50000th', async () => {
    const nodeAt = (position: number) =>
      definition({ extra: [...Array<number>(position - 9).fill(0), probe] })
    expect(await judgeAgentDefinition(nodeAt(50_000))).toEqual(executable)
    expect(await judgeAgentDefinition(nodeAt(50_001))).toEqual(VALUES)
  })

  it('accepts as many references as the bytes hold, and names the bytes when they do not', async () => {
    const referring = (count: number) =>
      definition({
        references: Array.from({ length: count }, (_, index) => ({
          capability: { category: 'Tool', name: `t${index}` },
        })),
      })
    const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
    expect(bytesOf(referring(1500))).toBeLessThan(100_000)
    const judged = await judgeAgentDefinition(referring(1500))
    expect(judged.kind === 'accepted' && judged.value.references.length).toBe(1500)
    expect(bytesOf(referring(2500))).toBeGreaterThan(100_000)
    expect(await judgeAgentDefinition(referring(2500))).toEqual(BYTES)
  })

  it('stops at an object of 81 members and goes past one of 80', async () => {
    const members = (count: number) =>
      Object.fromEntries([
        ...Array.from({ length: count - 1 }, (_, index) => [`k${index}`, 0] as const),
        ['run', probe] as const,
      ])
    expect(await judgeAgentDefinition(definition({ extra: members(80) }))).toEqual(executable)
    expect(await judgeAgentDefinition(definition({ extra: members(81) }))).toEqual(MEMBERS)
  })

  it('refuses a number that has no JSON text before it reaches what follows', async () => {
    for (const number of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(
        await judgeAgentDefinition(definition({ extra: number, run: probe })),
        String(number),
      ).toEqual(malformed)
    }
    expect(await judgeAgentDefinition(definition({ extra: 1.5e308, run: probe }))).toEqual(
      executable,
    )
  })

  it('refuses a definition whose own text is longer than 100000 bytes although every value fits', async () => {
    const wide = '中'.repeat(9000)
    const reference = { capability: { category: wide, name: wide } }
    const refused = await judgeAgentDefinition(
      definition({ name: wide, references: [reference], attributes: [], extra: [wide] }),
    )
    expect(refused).toEqual(BYTES)
    const fits = await judgeAgentDefinition(definition({ name: wide, references: [reference] }))
    expect(fits).toMatchObject({ kind: 'accepted' })
  })
})

describe('the declaration limits of an extension batch', () => {
  const item = (extra: Record<string, unknown> = {}) => ({ ...extension, ...extra })

  it('reports the batch member that holds a value over a limit, and 0 for a limit of the whole text', async () => {
    const ok = item()
    expect(await judgeLoopExtensions([ok, ok, item({ extra: 'a'.repeat(10_001) })])).toEqual({
      ...TEXT,
      index: 2,
    })
    expect(await judgeLoopExtensions([ok, ok, item({ extra: nested(20, 0) })])).toEqual({
      ...DEPTH,
      index: 2,
    })
    const wide = Object.fromEntries(Array.from({ length: 81 }, (_, index) => [`k${index}`, 0]))
    expect(await judgeLoopExtensions([ok, ok, item({ extra: wide })])).toEqual({
      ...MEMBERS,
      index: 2,
    })
    expect(
      await judgeLoopExtensions([
        ok,
        ok,
        item({ extra: [...Array<number>(50_000).fill(0), probe] }),
      ]),
    ).toEqual({ ...VALUES, index: 0 })
    expect(
      await judgeLoopExtensions(Array.from({ length: 4 }, () => item({ name: '中'.repeat(9000) }))),
    ).toEqual({ ...BYTES, index: 0 })
  })

  it('reports the batch member whose 21st container is empty, as for a deeper one', async () => {
    const ok = item()
    expect(await judgeLoopExtensions([ok, item({ extra: nested(18, []) })])).toEqual({
      ...DEPTH,
      index: 1,
    })
    expect(await judgeLoopExtensions([ok, item({ needs: nested(18, {}) })])).toEqual({
      ...DEPTH,
      index: 1,
    })
    expect(await judgeLoopExtensions([ok, item({ extra: nested(18, []), run: probe })])).toEqual({
      ...DEPTH,
      index: 1,
    })
    expect(await judgeLoopExtensions([ok, item({ extra: nested(17, []), run: probe })])).toEqual({
      ...executable,
      index: 1,
    })
  })

  it('stops at a reference to the batch member itself and names the member', async () => {
    const cyclic: Record<string, unknown> = {}
    for (let index = 0; index < 79; index += 1) cyclic[`k${index}`] = 0
    cyclic['self'] = cyclic
    const ok = item()
    expect(await judgeLoopExtensions([ok, ok, cyclic])).toEqual({ ...malformed, index: 2 })
  })

  it('refuses a definition that contains itself as malformed', async () => {
    const cyclic: Record<string, unknown> = definition({})
    cyclic['self'] = cyclic
    expect(await judgeAgentDefinition(cyclic)).toEqual(malformed)
  })
})

describe('the limits of the output of an extension', () => {
  const base: ExtensionOutputJudgeInput = {
    position: 'before_action',
    dimension: null,
    purpose: null,
    power: 'rewrite',
    trigger: null,
    subject: {} as Subject,
    output: undefined,
  }

  function rewriteOf(members: Record<string, unknown>) {
    return judgeExtensionOutput({
      ...base,
      subject: members as unknown as Subject,
      output: { kind: 'rewrite', subject: members },
    })
  }

  it('accepts a value on level 64 and refuses one on level 65', () => {
    expect(rewriteOf({ n: nested(62, 0) })).toMatchObject({ kind: 'accepted' })
    expect(rewriteOf({ n: nested(63, 0) })).toEqual({ kind: 'refused', reason: 'malformed' })
  })

  it('accepts a subject of 10000 members and refuses one of 10001', () => {
    const members = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, index) => [`k${index}`, 0]))
    expect(rewriteOf(members(10_000))).toMatchObject({ kind: 'accepted' })
    expect(rewriteOf(members(10_001))).toEqual({ kind: 'refused', reason: 'malformed' })
  })

  it('accepts a string of 10000000 units and refuses one of 10000001', () => {
    expect(rewriteOf({ text: 'a'.repeat(10_000_000) })).toMatchObject({ kind: 'accepted' })
    expect(rewriteOf({ text: 'a'.repeat(10_000_001) })).toEqual({
      kind: 'refused',
      reason: 'malformed',
    })
  })

  it('accepts 1000000 JSON values and refuses 1000001', () => {
    const values = (count: number) => ({ list: Array<number>(count - 4).fill(0) })
    expect(rewriteOf(values(1_000_000))).toMatchObject({ kind: 'accepted' })
    expect(rewriteOf(values(1_000_001))).toEqual({ kind: 'refused', reason: 'malformed' })
  })
})
