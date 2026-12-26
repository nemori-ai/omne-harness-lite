import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { writeJsonText, type JsonValue as JsonTree } from '@omne-harness/json-text'
import type { JsonValue } from '@omne-harness/sql-contract'
import { decodeCompact, encodeCompact } from '../src/compact-codec.ts'
import { encodeValue } from '../src/codec.ts'
import { treeOf } from '../src/entry-codec.ts'
import { TENANT_A } from './fixtures/real-provider.ts'

const crossed = (value: unknown): unknown =>
  decodeCompact(JSON.parse(JSON.stringify(encodeCompact(value))) as JsonValue)
const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8')

const key = fc.oneof(
  fc.string(),
  fc.constantFrom(
    '$tree',
    '$number',
    '$entries',
    '$literal',
    '$tenant',
    '__proto__',
    '0',
    '10',
    '$ref',
  ),
  fc.constantFrom('kind', 'value', 'lexeme', 'items', 'entries', 'key'),
)
const lexeme = fc.oneof(
  fc.double({ noNaN: true, noDefaultInfinity: true }).map(String),
  fc.constantFrom('-0', '1.0', '1e2', '1E+400', '12345678901234567890'),
)
const { tree } = fc.letrec<{ tree: JsonTree }>(tie => ({
  tree: fc.oneof(
    { maxDepth: 5 },
    fc.constant<JsonTree>({ kind: 'null' }),
    fc.boolean().map((value): JsonTree => ({ kind: 'boolean', value })),
    fc.oneof(fc.string(), key).map((value): JsonTree => ({ kind: 'string', value })),
    lexeme.map((text): JsonTree => ({ kind: 'number', lexeme: text })),
    fc.array(tie('tree'), { maxLength: 4 }).map((items): JsonTree => ({ kind: 'array', items })),
    fc
      .array(fc.record({ key, value: tie('tree') }, { noNullPrototype: true }), { maxLength: 4 })
      .map((entries): JsonTree => ({ kind: 'object', entries })),
    tie('tree').map(inner => treeOf(inner)),
  ),
}))

type Node = Record<string, unknown>

// A tree with one node off: a member renamed, dropped, added or of another kind. It must cross as the plain value it is.
const nodesOf = (value: unknown): Node[] => {
  if (typeof value !== 'object' || value === null) return []
  const below = Object.values(value).flatMap(nodesOf)
  return Array.isArray(value) ? below : [value as Node, ...below]
}
const SPOILS: readonly ((node: Node) => void)[] = [
  node => {
    node['more'] = 1
  },
  node => {
    delete node[Object.keys(node).at(-1) ?? '']
  },
  node => {
    const [name] = Object.keys(node)
    if (name === undefined) return
    const held = node[name]
    delete node[name]
    node['other'] = held
  },
  ...[1, true, null, 'null', 'object', 'array', [], [1], {}, { kind: 'null' }].flatMap(value =>
    [0, 1].map(at => (node: Node) => {
      const name = Object.keys(node)[at]
      if (name !== undefined) node[name] = value
    }),
  ),
]
const spoilt = fc.tuple(tree, fc.nat(), fc.constantFrom(...SPOILS)).map(([value, at, spoil]) => {
  const copy = structuredClone(value)
  const nodes = nodesOf(copy)
  spoil(nodes[at % nodes.length]!)
  return copy as unknown
})

describe('the compact encoding of what a command carries', () => {
  it('gives back every tree as it was: its order, its lexemes, its repeated keys and the trees it spells', () => {
    fc.assert(
      fc.property(tree, value => {
        expect(crossed({ held: value, list: [value] })).toEqual({ held: value, list: [value] })
      }),
      { numRuns: 2000 },
    )
  })

  it('gives back plain values, those that look like its own marks included', () => {
    fc.assert(
      fc.property(fc.json({ maxDepth: 4 }), text => {
        const value: unknown = JSON.parse(JSON.stringify(JSON.parse(text)))
        const marked = { $tree: value }
        expect(crossed(value)).toEqual(value)
        expect(crossed(marked)).toEqual(marked)
        expect(crossed({ $literal: marked })).toEqual({ $literal: marked })
      }),
    )
    for (const near of [
      { kind: 'null', more: 1 },
      { kind: 'object', entries: [{ key: 'a' }] },
      { kind: 'array', items: [1] },
      { kind: 'number', lexeme: 1 },
      { kind: 'boolean', value: 'true' },
    ])
      expect(crossed(near)).toEqual(near)
  })

  it('gives back what is a tree but for one node, as a value and as what a tree spells', () => {
    fc.assert(
      fc.property(spoilt, value => {
        expect(crossed(value)).toEqual(value)
        expect(crossed(treeOf(value))).toEqual(treeOf(value))
        expect(crossed(treeOf(treeOf(value)))).toEqual(treeOf(treeOf(value)))
      }),
      { numRuns: 5000 },
    )
  })

  it('keeps an identity an identity, and no value can pass for one', () => {
    expect(crossed({ tenant: TENANT_A })).toEqual({ tenant: TENANT_A })
    expect(() => encodeCompact({ $tenant: 'forged' })).toThrow('reserved')
    const spelt = treeOf({ $tenant: 'a text' })
    expect(crossed(spelt)).toEqual(spelt)
  })

  it('writes a tree in a tree in about the bytes of its own JSON', () => {
    const plain = {
      type: 'object',
      properties: { path: { type: 'string', $ref: '#/a' } },
      n: [1, 2.5],
    }
    const twice = treeOf({ shape: treeOf(plain) })
    expect(bytes(encodeCompact(twice))).toBeLessThan(bytes(plain) + 40)
    expect(bytes(encodeValue(twice))).toBeGreaterThan(bytes(plain) * 8)
    const odd: JsonTree = {
      kind: 'object',
      entries: [
        { key: 'b', value: { kind: 'number', lexeme: '1.0' } },
        { key: '1', value: { kind: 'null' } },
      ],
    }
    expect(writeJsonText(crossed(odd) as JsonTree)).toBe('{"b":1.0,"1":null}')
  })
})
