import type { OfficialDeclares, OfficialModelConsumer } from '@omne-harness/plugin-official/cordis'

/** The system component goals act as. */
export const GOAL_COMPONENT = 'goal'

export const TOOLS_POINT = 'tool.tools'

/** What goals need read before any of their code runs. */
export const goalDeclares = {
  package: '@omne-harness/goal-plugin',
  storage: async () => (await import('@omne-harness/goal-local')).goalSqlMaterials(),
  actors: [{ component: GOAL_COMPONENT, purposes: ['session-create', 'session-input'] }],
  tools: [
    {
      name: 'Goal',
      point: TOOLS_POINT,
      package: '@omne-harness/goal-tools',
      export: 'goalToolModule',
      capabilities: [],
      construction: { resultMaxBytes: 1_048_576 },
    },
  ],
  modelConsumers: [
    {
      owner: '@omne-harness/goal-decisions',
      evidence: 'goal-decisions-consumer-evidence',
      verify: async (given: Parameters<OfficialModelConsumer['verify']>[0]) =>
        (await import('@omne-harness/goal-decisions')).verifyDecisionHandoff(given),
      ofSession: true,
    },
  ],
} as const satisfies OfficialDeclares
