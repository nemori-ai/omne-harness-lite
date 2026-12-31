import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/model-host-local')

it('the root entry exports the credential port over the secret custody, the send path, the official profiles and their catalog, the owner of looked-up costs and nothing else at runtime', () => {
  const root = rootEntry
  expect(Object.keys(root).sort()).toEqual([
    'COST_LOOKUP_OWNER',
    'SendResourceDefect',
    'assembleLocalModel',
    'createDecisionPreparation',
    'createEmbeddingPreparation',
    'createGenerationPreparation',
    'createLivePreparation',
    'createPiSendResources',
    'createRerankPreparation',
    'createSecretCredentialPort',
    'officialCatalog',
    'officialProfileAdoption',
    'officialProfiles',
    'officialSupplierProviders',
  ])
})
