import { expect, it } from 'vitest'
import { rulesAwayTold, type RulesAwayOf } from '../src/index.ts'

const at = (name: string): RulesAwayOf => ({
  workspace: `wsp_${name}`,
  at: { instance: `wsi_${name}`, name, directory: `/work/${name}` },
})

it('tells nothing when none is away', () => {
  expect(rulesAwayTold([])).toBeNull()
})

it('names each with where it is, and one whose directory is not there as not to be had', () => {
  const told = rulesAwayTold([at('house'), { workspace: 'wsp_gone', at: null }])
  expect(told?.says).toMatch(/hold for all your work.*not attached.*say in your answer/su)
  expect(told?.workspaces).toEqual([
    { workspace: 'wsp_house', instance: 'wsi_house', name: 'house', directory: '/work/house' },
    { workspace: 'wsp_gone', unavailable: true },
  ])
})

it('names five at most and counts the others', () => {
  const told = rulesAwayTold(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(at))
  expect(told?.workspaces).toHaveLength(5)
  expect(told?.more).toBe(2)
})
