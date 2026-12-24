import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/goal-access')
const cordisEntry = await import('@omne-harness/goal-access/cordis')

it('the root entry exports the contribution, and the Cordis entry the plugin that mounts it', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createGoalContribution'])
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createGoalAccessPlugin'])
})
