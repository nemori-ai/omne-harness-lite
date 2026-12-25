import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/goal-local')
const cordisEntry = await import('@omne-harness/goal-local/cordis')

it('the root exports the SQL materials, the store, the application and the policy', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'EXAMINERS',
    'GoalPolicyError',
    'OFFICIAL_AGENTS',
    'createGoalLocalApplication',
    'createSqlGoalStore',
    'examinationSettingsOf',
    'goalJudgeItems',
    'goalJudgeSettings',
    'goalPersistenceParticipant',
    'goalPolicySchema',
    'goalSqlMaterials',
    'judgeModelOf',
    'judgeSettingOf',
  ])
})

it('the cordis entry exports the plugin factory', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createGoalLocalPlugin'])
})
