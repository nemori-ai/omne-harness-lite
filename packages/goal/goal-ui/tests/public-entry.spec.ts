import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/goal-ui')
const cordisEntry = await import('@omne-harness/goal-ui/cordis')

it('the root entry exports the driver and the panel, and the Cordis entry the module', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['GoalDriver', 'GoalPanel'])
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'GOAL_IN_SESSION',
    'GOAL_TAB_ORDER',
    'createGoalUiModule',
    'goalParts',
  ])
})
