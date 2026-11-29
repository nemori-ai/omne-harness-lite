import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import { refOf } from '../src/journal/facts.ts'
import { canonical, copySharingKept, isKept, keep } from '../src/testing/canonical.ts'

// The canonical form as it was written before any value was kept: what every digest on record was made from.
function formAsRecorded(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (ArrayBuffer.isView(value)) {
    return `bytes(${[...new Uint8Array(value.buffer, value.byteOffset, value.byteLength)].join(',')})`
  }
  if (Array.isArray(value)) return `[${value.map(formAsRecorded).join(',')}]`
  if (value instanceof Set) return `set(${[...value].map(formAsRecorded).sort().join(',')})`
  const members = Object.entries(value)
    .filter(([, member]) => member !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  return `{${members.map(([key, member]) => `${JSON.stringify(key)}:${formAsRecorded(member)}`).join(',')}}`
}

const leaf = fc.oneof(
  fc.string({ maxLength: 12 }),
  fc.integer(),
  fc.double(),
  fc.boolean(),
  fc.constant(null),
  fc.constant(undefined),
)
const data = fc.letrec<{ value: unknown }>(tie => ({
  value: fc.oneof(
    { depthSize: 'small' },
    leaf,
    fc.array(tie('value'), { maxLength: 4 }),
    fc.dictionary(fc.string({ maxLength: 6 }), tie('value'), { maxKeys: 4 }),
  ),
})).value

function plainParts(value: unknown, found: object[] = []): object[] {
  if (value === null || typeof value !== 'object') return found
  found.push(value)
  for (const member of Object.values(value)) plainParts(member, found)
  return found
}

describe('a kept value', () => {
  it('has the canonical form it had before it was kept, the first time and every time after', () => {
    fc.assert(
      fc.property(data, value => {
        const kept = keep(structuredClone(value))
        expect(canonical(kept)).toBe(formAsRecorded(value))
        expect(canonical(kept)).toBe(formAsRecorded(value))
      }),
      { numRuns: 500 },
    )
  })

  it('gives a value that contains it the form the whole had before', () => {
    fc.assert(
      fc.property(data, data, (inner, outer) => {
        const kept = keep(structuredClone(inner))
        canonical(kept)
        expect(canonical({ inner: kept, outer, list: [kept, outer] })).toBe(
          formAsRecorded({ inner, outer, list: [inner, outer] }),
        )
      }),
      { numRuns: 300 },
    )
  })

  it('has the reference it had before it was kept', () => {
    fc.assert(
      fc.property(data, value => {
        const kept = keep(structuredClone(value))
        expect(refOf(kept)).toEqual(refOf(structuredClone(value)))
        expect(refOf(kept)).toEqual(refOf(structuredClone(value)))
      }),
      { numRuns: 300 },
    )
  })

  it('has one reference, made once: the same one each time it is asked for', () => {
    const kept = keep({ list: [1, 2], inner: { name: 'a' } })
    const ref = refOf(kept)
    expect(refOf(kept)).toBe(ref)
    expect(Object.isFrozen(ref)).toBe(true)
    expect(refOf(kept.inner)).toBe(refOf(kept.inner))
  })

  it('is kept once: keeping it again, or keeping what contains it, does not walk it again', () => {
    const inner = keep({ list: [1, 2, 3], deep: { name: 'a' } })
    const frozen = vi.spyOn(Object, 'freeze')
    try {
      keep(inner)
      expect(frozen).not.toHaveBeenCalled()
      const outer = keep({ inner, own: [1] })
      expect(isKept(outer)).toBe(true)
      expect(frozen.mock.calls.map(([value]) => value)).toEqual([outer.own, outer])
    } finally {
      frozen.mockRestore()
    }
  })

  it('may be an object without a prototype', () => {
    const bare = Object.assign(Object.create(null) as Record<string, unknown>, { name: 'a' })
    expect(isKept(keep({ bare }))).toBe(true)
    expect(Object.isFrozen(bare)).toBe(true)
    expect(canonical({ bare })).toBe('{"bare":{"name":"a"}}')
  })

  it('cannot be changed in place, at any depth', () => {
    fc.assert(
      fc.property(data, value => {
        const kept = keep(structuredClone(value))
        expect(isKept(kept)).toBe(true)
        for (const part of plainParts(kept)) expect(Object.isFrozen(part)).toBe(true)
      }),
      { numRuns: 300 },
    )
    const kept = keep({ list: [1], inner: { name: 'a' } })
    expect(() => kept.list.push(2)).toThrow(TypeError)
    expect(() => {
      kept.inner.name = 'b'
    }).toThrow(TypeError)
  })

  it('is shared by a copy of what contains it, and the rest of the copy is new', () => {
    fc.assert(
      fc.property(data, data, (inner, outer) => {
        const kept = keep({ inner: structuredClone(inner) })
        const whole = { kept, outer: { value: outer } }
        const copied = copySharingKept(whole)
        expect(copied).toEqual(whole)
        expect(copied).not.toBe(whole)
        expect(copied.kept).toBe(kept)
        expect(copied.outer).not.toBe(whole.outer)
      }),
      { numRuns: 300 },
    )
  })
})

describe('a value that holds bytes or a set', () => {
  it('is left as it was, with everything that contains it, and its form follows what it holds', () => {
    const members = new Set(['a'])
    const bytes = new Uint8Array([1, 2])
    const value = { plain: { name: 'a' }, members, inner: { bytes } }
    keep(value)
    expect(isKept(value)).toBe(false)
    expect(isKept(value.inner)).toBe(false)
    expect(isKept(value.plain)).toBe(true)
    expect(canonical(value)).toBe(formAsRecorded(value))
    members.add('b')
    bytes[0] = 9
    expect(canonical(value)).toBe(formAsRecorded(value))
    expect(canonical(value)).toContain('set("a","b")')
    expect(canonical(value)).toContain('bytes(9,2)')
  })

  it('is left as it was however deep the bytes are, and its reference follows what it holds', () => {
    const bytes = new Uint8Array([1])
    const value = { middle: { inner: { bytes } }, beside: { name: 'a' } }
    keep(value)
    expect(isKept(value.middle.inner)).toBe(false)
    expect(isKept(value.middle)).toBe(false)
    expect(isKept(value)).toBe(false)
    expect(Object.isFrozen(value.middle)).toBe(false)
    expect(isKept(value.beside)).toBe(true)
    const before = refOf(value)
    bytes[0] = 7
    expect(refOf(value)).not.toEqual(before)
    expect(canonical(value)).toBe(formAsRecorded(value))
  })

  it('is copied whole, bytes and set included', () => {
    const value = { members: new Set(['a']), bytes: new Uint8Array([1, 2]) }
    const copied = copySharingKept(value)
    expect(copied).toEqual(value)
    expect(copied.members).not.toBe(value.members)
    expect(copied.bytes).not.toBe(value.bytes)
  })
})
