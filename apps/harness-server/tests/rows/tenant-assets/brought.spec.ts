import { expect, it } from 'vitest'
import { broughtTold, type BroughtThing } from '../../../src/rows/tenant-assets/brought.ts'

const BOUNDS = { things: 30, letters: 240, bytes: 6_000 }
const WORDS = { kind: 'skills', says: 'Read one first.', find: 'search with Skills' } as const
const toldOf = (things: readonly BroughtThing[], beyond = 0) =>
  broughtTold(WORDS, things, beyond, BOUNDS)
const many = (count: number, words = 'How we do it.') =>
  Array.from({ length: count }, (_, at) => ({ name: `way-${String(at)}`, for: words }))
const bytes = (told: unknown) => new TextEncoder().encode(JSON.stringify(told)).byteLength

it('names each thing, what it is for and where it is from, in the order given', () => {
  const things = [
    { name: 'weekly', for: 'How we write our weekly.', from: 'house' },
    { name: 'bare' },
  ]
  expect(toldOf(things)).toEqual({ says: 'Read one first.', skills: things })
})

it('tells nothing when the workspaces bring none', () => {
  expect(toldOf([])).toBeNull()
})

it('weighs no more than its bounds however many there are and however long they are, and counts every one left out', () => {
  const few = toldOf(many(BOUNDS.things), 2_000)
  expect(few?.skills).toHaveLength(BOUNDS.things)
  expect(few?.more).toEqual({ skills: 2_000, find: 'search with Skills' })
  const more = toldOf(many(BOUNDS.things + 10))
  expect([more?.skills.length, more?.more?.skills]).toEqual([BOUNDS.things, 10])
  const whole = 'x'.repeat(BOUNDS.letters)
  expect(toldOf([{ name: 'just', for: whole }])?.skills[0]?.for).toBe(whole)
  const long = toldOf(many(50, '做'.repeat(9_000)), 7)
  expect(bytes(long)).toBeLessThanOrEqual(BOUNDS.bytes)
  expect(long?.skills[0]?.for).toHaveLength(BOUNDS.letters)
  expect((long?.skills.length ?? 0) + (long?.more?.skills ?? 0)).toBe(57)
})
