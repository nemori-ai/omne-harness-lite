import type { OfficialDeclares } from '@omne-harness/plugin-official/cordis'

export const TOOLS_POINT = 'tool.tools'

/** What office files need read before any of their code runs. */
export const officeDeclares = {
  package: '@omne-harness/office-files-plugin',
  tools: [
    {
      name: 'Office',
      point: TOOLS_POINT,
      package: '@omne-harness/office-files-tools',
      export: 'officeToolModule',
      capabilities: [],
      construction: { resultMaxBytes: 65_536, fileMaxBytes: 50 * 1024 * 1024 },
    },
  ],
} as const satisfies OfficialDeclares
