import type { OfficialDeclares } from '@omne-harness/plugin-official/cordis'

/** The system component long runs act as. */
export const LONG_RUN_COMPONENT = 'long-run'
export const TOOLS_POINT = 'tool.tools'

/** What long runs need read before any of their code runs. */
export const longRunDeclares = {
  package: '@omne-harness/long-run-plugin',
  storage: async () => (await import('@omne-harness/long-run-local')).longRunSqlMaterials(),
  actors: [{ component: LONG_RUN_COMPONENT, purposes: ['session-input'] }],
  tools: [
    {
      name: 'LongRun',
      point: TOOLS_POINT,
      package: '@omne-harness/long-run-tools',
      export: 'longRunToolModule',
      capabilities: [],
      construction: { resultMaxBytes: 262_144, answerInFrontMs: 3_000 },
    },
  ],
} as const satisfies OfficialDeclares
