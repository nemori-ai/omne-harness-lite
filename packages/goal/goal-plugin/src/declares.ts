import type { OfficialDeclares } from '@omne-harness/plugin-official/cordis'

/** The system component goals act as. */
export const GOAL_COMPONENT = 'goal'

/** What goals need read before any of their code runs. */
export const goalDeclares = {
  package: '@omne-harness/goal-plugin',
  storage: async () => (await import('@omne-harness/goal-local')).goalSqlMaterials(),
  actors: [{ component: GOAL_COMPONENT, purposes: ['session-create', 'session-input'] }],
  tools: [
    {
      name: 'Goal',
      package: '@omne-harness/goal-tools',
      export: 'goalToolModule',
      capabilities: [],
      construction: { resultMaxBytes: 1_048_576 },
      forTheWork: true,
    },
  ],
  modelConsumers: [
    {
      owner: '@omne-harness/goal-decisions',
      evidence: 'goal-decisions-consumer-evidence',
      verify: async given =>
        (await import('@omne-harness/goal-decisions')).verifyDecisionHandoff(given),
      ofSession: true,
    },
  ],
} as const satisfies OfficialDeclares
