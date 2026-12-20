import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import {
  canonicalDigest,
  canonicalJson,
  canonicalJsonOf,
  isStrictJson,
} from '@omne-harness/canonical-json'
import {
  canonicalDigestFromStrictText,
  canonicalJsonFromStrictText,
  createCanonicalOperator,
  loadNativeCanonicalBinding,
  type NativeCanonicalBinding,
} from '../src/native-operator.ts'
import { canonicalRecordText } from '../src/record.ts'
import { writeCanonicalTs } from '../src/ts-canonical.ts'

function seeded(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state
  }
}

const KEY_POOL = [
  'z',
  'a',
  'm',
  'alpha',
  'beta',
  'a"b\\c\n\t',
  'é',
  '你好',
  '😀',
  '',
  '￿',
  '0',
  '10',
  '2',
  '',
]

function randomValue(next: () => number, depth: number): unknown {
  if (depth <= 0) {
    switch (next() % 6) {
      case 0:
        return null
      case 1:
        return (next() & 1) === 0
      case 2:
        return ((next() % 200_000) - 100_000) / 100
      case 3:
        return -0
      case 4:
        return KEY_POOL[next() % KEY_POOL.length]
      default:
        return `str_${next() % 1000}_😀__"\\`
    }
  }
  if ((next() & 3) === 0) {
    const length = next() % 6
    return Array.from({ length }, () => randomValue(next, depth - 1))
  }
  const count = 1 + (next() % 8)
  const out: Record<string, unknown> = {}
  for (let index = 0; index < count; index += 1) {
    const key = `${KEY_POOL[next() % KEY_POOL.length]}_${index % 4}`
    out[key] = randomValue(next, depth - 1)
  }
  return out
}

it('native Rust operator matches TypeScript oracle byte-for-byte across random Unicode and surrogate-ordered trees', () => {
  const binding = loadNativeCanonicalBinding()
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    expect(binding).not.toBeNull()
  }
  if (binding === null) return

  const operator = createCanonicalOperator(
    {
      canonicalizeValidatedText: raw => writeCanonicalTs(JSON.parse(raw)),
      digestValidatedText: raw =>
        `sha256:${createHash('sha256')
          .update(writeCanonicalTs(JSON.parse(raw)), 'utf8')
          .digest('hex')}`,
    },
    binding,
    0,
  )
  expect(operator.kind).toBe('native')

  const rand = seeded(0x2491_cafe)
  const distinct = new Set<string>()
  for (let trial = 0; trial < 250; trial += 1) {
    const sample = randomValue(rand, 3)
    expect(isStrictJson(sample)).toBe(true)
    const raw = JSON.stringify(sample)
    distinct.add(raw)
    const expectedText = writeCanonicalTs(sample as never)
    const expectedDigest = `sha256:${createHash('sha256').update(expectedText, 'utf8').digest('hex')}`
    expect(operator.canonicalizeValidatedText(raw)).toBe(expectedText)
    expect(operator.digestValidatedText(raw)).toBe(expectedDigest)
  }
  console.log('canonical-json distinct random trees:', distinct.size)
  expect(distinct.size).toBeGreaterThan(200)

  const big: Record<string, unknown> = {}
  for (let index = 40; index >= 0; index -= 1) {
    big[`_${index}`] = { z: index, '😀': [index, `v_${index}`], a: true }
    big[`😀_${index}`] = randomValue(rand, 2)
  }
  const expectedBig = writeCanonicalTs(big as never)
  const expectedBigDigest = `sha256:${createHash('sha256').update(expectedBig, 'utf8').digest('hex')}`
  const rawBig = JSON.stringify(big)
  expect(canonicalJson(big)).toBe(expectedBig)
  expect(canonicalJsonOf(big as never)).toBe(expectedBig)
  expect(canonicalDigest(big)).toBe(expectedBigDigest)
  expect(canonicalJsonFromStrictText(rawBig)).toBe(expectedBig)
  expect(canonicalDigestFromStrictText(rawBig)).toBe(expectedBigDigest)
})

it('falls back cleanly to TypeScript when native binary is missing or incompatible, and propagates operator errors', () => {
  expect(
    loadNativeCanonicalBinding(() => {
      throw new Error('ENOENT')
    }, '/nonexistent/addon.node'),
  ).toBeNull()

  expect(loadNativeCanonicalBinding(() => null, '/fake/addon.node')).toBeNull()
  expect(loadNativeCanonicalBinding(() => undefined, '/fake/addon.node')).toBeNull()
  expect(loadNativeCanonicalBinding(() => ({}), '/fake/addon.node')).toBeNull()
  expect(
    loadNativeCanonicalBinding(() => ({ operatorsVersion: () => 'wrong/0' }), '/fake/addon.node'),
  ).toBeNull()
  expect(
    loadNativeCanonicalBinding(
      () => ({
        operatorsVersion: () => 'omne-native-operators/1',
        canonicalizeStrictJsonText: () => '{}',
      }),
      '/fake/addon.node',
    ),
  ).toBeNull()

  const fallback = createCanonicalOperator(
    {
      canonicalizeValidatedText: raw => writeCanonicalTs(JSON.parse(raw)),
      digestValidatedText: raw =>
        `sha256:${createHash('sha256')
          .update(writeCanonicalTs(JSON.parse(raw)), 'utf8')
          .digest('hex')}`,
    },
    null,
    0,
  )
  expect(fallback.kind).toBe('ts')
  expect(fallback.canonicalizeValidatedText('{"b":1,"a":2}')).toBe('{"a":2,"b":1}')

  const throwingBinding: NativeCanonicalBinding = {
    operatorsVersion: () => 'omne-native-operators/1',
    canonicalizeStrictJsonText: () => {
      throw new Error('native canonicalize fault')
    },
    canonicalDigestStrictJsonText: () => {
      throw new Error('native digest fault')
    },
  }
  const throwingOp = createCanonicalOperator(
    {
      canonicalizeValidatedText: raw => raw,
      digestValidatedText: raw => raw,
    },
    throwingBinding,
    0,
  )
  expect(() => throwingOp.canonicalizeValidatedText('{"a":1}')).toThrow('native canonicalize fault')
  expect(() => throwingOp.digestValidatedText('{"a":1}')).toThrow('native digest fault')
})

it('canonicalRecordText handles loose JSON.stringify parity and strictScalars mode', () => {
  expect(canonicalRecordText(undefined, { undefinedAsNull: true })).toBe('null')
  expect(canonicalRecordText(undefined)).toBeUndefined()
  expect(
    canonicalRecordText({
      z: [1, undefined, () => 1, Symbol('s'), Number.NaN, Number.POSITIVE_INFINITY],
      a: 'ok',
      skip: undefined,
      fn: () => 2,
      sym: Symbol('x'),
      nested: { b: false, a: true },
      dated: { toJSON: () => ({ y: 2, x: 1 }) },
    }),
  ).toBe(
    '{"a":"ok","dated":{"x":1,"y":2},"nested":{"a":true,"b":false},"z":[1,null,null,null,null,null]}',
  )

  expect(() => canonicalRecordText(1n)).toThrow(TypeError)
  expect(() => canonicalRecordText(Number.NaN, { strictScalars: true })).toThrow(TypeError)
  expect(() => canonicalRecordText(() => 1, { strictScalars: true })).toThrow(TypeError)
  expect(() => canonicalRecordText(Symbol('s'), { strictScalars: true })).toThrow(TypeError)
  expect(
    canonicalRecordText(
      { b: 2, a: 1, drop: undefined, keep: { toJSON: 'literal', c: null } },
      { strictScalars: true },
    ),
  ).toBe('{"a":1,"b":2,"keep":{"c":null,"toJSON":"literal"}}')
})
