import type { OfficialDeclares } from '@omne-harness/plugin-official/cordis'

/** The system component the IM acts as. */
export const IM_COMPONENT = 'im'
export const TOOLS_POINT = 'tool.tools'

/** What the IM needs read before any of its code runs. */
export const imDeclares = {
  package: '@omne-harness/im-plugin',
  storage: async () => (await import('@omne-harness/im-local')).imSqlMaterials(),
  actors: [{ component: IM_COMPONENT, purposes: ['session-create', 'session-input'] }],
  tools: [
    {
      name: 'IM',
      point: TOOLS_POINT,
      package: '@omne-harness/im-tools',
      export: 'imToolModule',
      capabilities: [],
      construction: { resultMaxBytes: 262_144 },
    },
  ],
} as const satisfies OfficialDeclares
