import { expect, it } from 'vitest'
import {
  beforeStepMsIn,
  DEFAULT_BEFORE_STEP_MS,
  workspaceBeforeStepSettings,
} from '../src/index.ts'

it('gives the seconds a tenant set, three when none are set, and nothing for what is no value of it', () => {
  const [item] = workspaceBeforeStepSettings.items
  if (item === undefined) throw new Error('it has one item')
  const { id } = item
  expect(DEFAULT_BEFORE_STEP_MS).toBe(3_000)
  expect(beforeStepMsIn({ [id]: 10 })).toBe(10_000)
  expect(beforeStepMsIn({})).toBe(3_000)
  for (const wrong of [0, 61, 1.5, '3', null]) {
    const ms = beforeStepMsIn({ [id]: wrong })
    expect(ms).toBe(wrong === null ? 3_000 : null)
  }
})
