import type { GoalStore } from '@omne-harness/goal'
import { describe, expect, it } from 'vitest'
import { createStanding } from '../src/standing.ts'

const AWAY = { kind: 'unavailable' } as const
const nothing = { kind: 'read', value: null } as const
const standing = (examined: unknown, own: unknown) =>
  createStanding({
    examinedBy: async () => examined,
    latest: async () => own,
  } as unknown as GoalStore)

describe('what others may know of the goals of a line', () => {
  it('is not known when either read is: a line is never told to have no goal for a read that failed', async () => {
    expect(await standing(AWAY, nothing).of('tenant-1', 'line-1')).toEqual(AWAY)
    expect(await standing(nothing, AWAY).of('tenant-1', 'line-1')).toEqual(AWAY)
  })

  it('says whether the line examines and whether it has a goal, each by its own read', async () => {
    const some = { kind: 'read', value: {} }
    const has = async (examined: unknown, own: unknown) =>
      standing(examined, own).of('tenant-1', 'line-1')
    expect(await has(some, nothing)).toMatchObject({ value: { examines: true, has: false } })
    expect(await has(nothing, some)).toMatchObject({ value: { examines: false, has: true } })
  })
})
