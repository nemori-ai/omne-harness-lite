import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import {
  canonicalDigest,
  canonicalJson,
  canonicalJsonOf,
  isStrictJson,
} from '@omne-harness/canonical-json'

const rootEntry = await import('@omne-harness/canonical-json')

function oracleWrite(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(oracleWrite).join(',')}]`
  const object = value as Record<string, unknown>
  const keys = Object.keys(object).sort()
  return `{${keys.map(key => `${JSON.stringify(key)}:${oracleWrite(object[key])}`).join(',')}}`
}

it('writes the same canonical text and digest as the oracle', () => {
  const values: unknown[] = [
    null,
    true,
    false,
    0,
    -0,
    1,
    -1.5,
    1e21,
    '',
    'a"b\\c\n',
    '\u{1f600}',
    [],
    {},
    [1, 'a', null, { b: 2, a: [3] }],
    { z: 1, a: { y: true, x: [] }, m: 'é' },
  ]
  for (const value of values) {
    expect(canonicalJson(value)).toBe(oracleWrite(value))
    expect(canonicalJsonOf(value as never)).toBe(oracleWrite(value))
    expect(canonicalDigest(value)).toBe(
      `sha256:${createHash('sha256').update(oracleWrite(value), 'utf8').digest('hex')}`,
    )
  }
})

it('rejects everything that is not strict JSON', () => {
  const cycle: unknown[] = []
  cycle.push(cycle)
  const getter = Object.defineProperty({}, 'a', { enumerable: true, get: () => 1 })
  const sparse: unknown[] = []
  sparse.length = 2
  sparse[1] = 1
  const withSymbol = { a: 1, [Symbol('s')]: 2 }
  const withExtra = Object.assign([1], { extra: 2 })
  for (const value of [
    undefined,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    1n,
    () => 1,
    new Date(0),
    cycle,
    getter,
    sparse,
    withSymbol,
    withExtra,
    '\ud800',
  ]) {
    expect(isStrictJson(value)).toBe(false)
    expect(() => canonicalJson(value)).toThrow(TypeError)
  }
  expect(isStrictJson({ a: [1, { b: 'c' }] })).toBe(true)
})

it('exports the canonical JSON surface and nothing else', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'canonicalDigest',
    'canonicalJson',
    'canonicalJsonOf',
    'isStrictJson',
  ])
})

it('refuses an object with a member JSON would leave out unsaid', () => {
  const hidden = Object.defineProperty({ a: 1 }, 'b', { value: 2 })
  for (const write of [canonicalJson, canonicalDigest])
    expect(() => write(hidden)).toThrow(TypeError)
  expect(isStrictJson(hidden)).toBe(false)
})
