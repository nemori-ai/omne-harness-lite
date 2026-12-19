import { describe, expect, it } from 'vitest'
import { PERMISSION_TARGET_LIMITS, withPick, withoutPick } from '../src/index.ts'

const A = 'https://a.test'
const B = 'https://b.test'
const plain = { pick: 'ask', allowedSet: null }
const locked = { pick: null, allowedSet: ['deny', 'ask'] }
const targeted = { pick: 'ask', allowedSet: null, targets: [{ target: A, pick: 'auto' }] }

describe('a pick set on a tenant value, for the whole item or for one target', () => {
  it('sets the pick of the whole item and keeps the allowed set and every target', () => {
    expect(withPick(null, 'auto')).toEqual({ pick: 'auto', allowedSet: null })
    expect(withPick(locked, 'ask')).toEqual({ pick: 'ask', allowedSet: ['deny', 'ask'] })
    expect(withPick(targeted, 'deny')).toEqual({ ...targeted, pick: 'deny' })
  })

  it('sets the pick of one target and keeps the pick of the whole item and the other targets', () => {
    expect(withPick(null, 'auto', A)).toEqual({
      pick: null,
      allowedSet: null,
      targets: [{ target: A, pick: 'auto' }],
    })
    expect(withPick(plain, 'deny', B)).toEqual({ ...plain, targets: [{ target: B, pick: 'deny' }] })
    expect(withPick(targeted, 'deny', A)).toEqual({
      ...targeted,
      targets: [{ target: A, pick: 'deny' }],
    })
    expect(withPick(targeted, 'deny', B)?.targets).toEqual([
      { target: A, pick: 'auto' },
      { target: B, pick: 'deny' },
    ])
  })

  it('refuses a new target past the limit, and still changes one already there', () => {
    const full = {
      ...plain,
      targets: Array.from({ length: PERMISSION_TARGET_LIMITS.perRule }, (_, n) => ({
        target: `https://s${n}.test`,
        pick: 'auto',
      })),
    }
    expect(withPick(full, 'deny', 'https://new.test')).toBeUndefined()
    expect(withPick(full, 'deny', 'https://s7.test')?.targets).toEqual(
      full.targets.map(entry =>
        entry.target === 'https://s7.test' ? { ...entry, pick: 'deny' } : entry,
      ),
    )
  })
})

describe('a pick cleared from a tenant value, for the whole item or for one target', () => {
  it('clears the pick of the whole item and keeps what else the value holds', () => {
    expect(withoutPick(null)).toBeNull()
    expect(withoutPick(plain)).toBeNull()
    expect(withoutPick(locked)).toEqual(locked)
    expect(withoutPick(targeted)).toEqual({ ...targeted, pick: null })
  })

  it('clears one target and keeps the rest, and leaves nothing when nothing is left', () => {
    expect(withoutPick(targeted, A)).toEqual(plain)
    expect(withoutPick(targeted, B)).toEqual(targeted)
    expect(withoutPick(plain, A)).toEqual(plain)
    expect(withoutPick(locked, A)).toEqual(locked)
    expect(
      withoutPick({ pick: null, allowedSet: null, targets: [{ target: A, pick: 'auto' }] }, A),
    ).toBeNull()
  })
})
