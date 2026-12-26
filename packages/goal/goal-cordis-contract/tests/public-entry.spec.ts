import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/goal-cordis-contract')
const cordisEntry = await import('@omne-harness/goal-cordis-contract/cordis')

it('exports nothing on the root: the root does not know Cordis', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual([])
})

it('exports the four service definitions and their keys on the cordis entry', () => {
  const cordis = cordisEntry
  expect(Object.keys(cordis).sort()).toEqual([
    'GoalCheckingService',
    'GoalReconcilingService',
    'GoalStandingService',
    'GoalsService',
    'goalCheckingKey',
    'goalReconcilingKey',
    'goalStandingKey',
    'goalsKey',
  ])
  expect(cordis.goalCheckingKey).toBe('goalChecking')
  expect(cordis.GoalCheckingService.provide).toBe(cordis.goalCheckingKey)
  expect(cordis.goalsKey).toBe('goals')
  expect(cordis.goalReconcilingKey).toBe('goalReconciling')
  expect(cordis.goalStandingKey).toBe('goalStanding')
  expect(cordis.GoalStandingService.provide).toBe(cordis.goalStandingKey)
  expect(cordis.GoalsService.provide).toBe(cordis.goalsKey)
  expect(cordis.GoalReconcilingService.provide).toBe(cordis.goalReconcilingKey)
})
