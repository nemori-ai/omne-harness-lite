import { expect, it, vi } from 'vitest'
import { canonical, digest } from '../src/records.ts'

function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const member of Object.values(value)) frozen(member)
    Object.freeze(value)
  }
  return value
}

const sample = () => ({ b: [1, { z: null, a: 'x' }, undefined], a: { d: undefined, c: 'é' } })
const TEXT = '{"a":{"c":"é"},"b":[1,{"a":"x","z":null},null]}'

it('writes the same text for a value frozen through and through as for one that is not, however often', () => {
  const kept = frozen(sample())
  expect(canonical(sample())).toBe(TEXT)
  expect(canonical(kept)).toBe(TEXT)
  expect(canonical(kept)).toBe(TEXT)
  expect(digest(kept)).toBe(digest(sample()))
})

it('walks a value frozen through and through once, and a part of it kept inside a new value not again', () => {
  const kept = frozen(sample())
  canonical(kept)
  const entries = vi.spyOn(Object, 'entries')
  try {
    expect(canonical(kept)).toBe(TEXT)
    expect(entries).not.toHaveBeenCalled()
    expect(canonical([kept.a, kept.b])).toBe('[{"c":"é"},[1,{"a":"x","z":null},null]]')
    expect(entries).not.toHaveBeenCalled()
  } finally {
    entries.mockRestore()
  }
})

it('writes anew a value that can still change', () => {
  const open = sample()
  expect(canonical(open)).toBe(TEXT)
  open.a.c = 'e'
  expect(canonical(open)).toBe(TEXT.replace('é', 'e'))
})

it('writes anew a frozen value that holds a part that can still change, and keeps the parts that cannot', () => {
  const still = frozen({ z: null, a: 'x' })
  const part: unknown[] = [1, still, undefined]
  const shell = Object.freeze({ b: part, a: frozen({ c: 'é' }) })
  expect(canonical(shell)).toBe(TEXT)
  part.push(2)
  expect(canonical(shell)).toBe(TEXT.replace('null]', 'null,2]'))
})

it('writes anew a frozen value one of whose members is computed when read', () => {
  let text = 'x'
  const computed = Object.freeze(
    Object.defineProperty({ b: 1 }, 'a', { enumerable: true, get: () => text }),
  )
  expect(canonical(computed)).toBe('{"a":"x","b":1}')
  text = 'y'
  expect(canonical(computed)).toBe('{"a":"y","b":1}')
  expect(canonical(Object.freeze([computed]))).toBe('[{"a":"y","b":1}]')
  text = 'z'
  expect(canonical(Object.freeze([computed]))).toBe('[{"a":"z","b":1}]')
})
