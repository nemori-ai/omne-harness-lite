import type { OfficialDeclares, OfficialModelConsumer } from '@omne-harness/plugin-official/cordis'

/** What reviews need read before any of their code runs. */
export const guardianDeclares = {
  package: '@omne-harness/guardian-plugin',
  storage: async () => (await import('@omne-harness/guardian-local')).guardianSqlMaterials(),
  reviewsActions: true,
  modelConsumers: [
    {
      owner: '@omne-harness/guardian-decisions',
      evidence: 'guardian-decisions-consumer-evidence',
      verify: async (given: Parameters<OfficialModelConsumer['verify']>[0]) =>
        (await import('@omne-harness/guardian-decisions')).verifyReviewHandoff(given),
      ofSession: true,
    },
  ],
} as const satisfies OfficialDeclares
