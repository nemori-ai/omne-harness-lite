import { describe, expect, it } from 'vitest'
import {
  onlyProhibits,
  PERMISSION_TARGET_LIMITS,
  permissionLayerRule,
  withPick,
  withoutPick,
  type PermissionRule,
} from '../src/index.ts'
import { definition } from './fixtures.ts'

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

describe('a change that only prohibits', () => {
  const picks = ['deny', 'ask', 'auto'] as const
  const rules = [null, ['deny', 'ask'], ['ask', 'auto']].flatMap(allowedSet =>
    [null, ...picks].flatMap(pick =>
      [undefined, ...picks].flatMap(a =>
        [undefined, ...picks].map((b): PermissionRule => {
          const targets = [
            ...(a === undefined ? [] : [{ target: A, pick: a }]),
            ...(b === undefined ? [] : [{ target: B, pick: b }]),
          ]
          return { pick, allowedSet, ...(targets.length === 0 ? {} : { targets }) }
        }),
      ),
    ),
  )
  const isTighter = (before: PermissionRule, after: PermissionRule) =>
    [undefined, A, B].every(target => {
      const [was, now] = [before, after].map(rule => permissionLayerRule(rule, target).pick)
      return now === was || now === 'deny'
    })

  it('leaves no target and no plain call with more than it had, over every pair of small rules', () => {
    const taken = rules.flatMap(before =>
      rules
        .filter(after => onlyProhibits(before, after, definition()))
        .map(after => ({ before, after })),
    )
    expect(taken.length).toBeGreaterThan(rules.length)
    expect(taken.filter(({ before, after }) => !isTighter(before, after))).toEqual([])
  })

  it('takes the prohibition of one gate or of one target, over anything set before', () => {
    const open = rules.filter(rule => rule.allowedSet?.includes('deny') ?? true)
    for (const target of [undefined, A])
      for (const before of [null, ...open])
        expect(onlyProhibits(before, withPick(before, 'deny', target)!, definition())).toBe(true)
  })

  it('refuses a wider pick, a target left out, and another allowed set', () => {
    expect(onlyProhibits(plain, { ...plain, pick: 'auto' }, definition())).toBe(false)
    expect(onlyProhibits(targeted, plain, definition())).toBe(false)
    expect(onlyProhibits(plain, { ...plain, allowedSet: ['deny'] }, definition())).toBe(false)
    expect(onlyProhibits(null, { ...targeted, pick: 'deny' }, definition())).toBe(false)
  })
})
