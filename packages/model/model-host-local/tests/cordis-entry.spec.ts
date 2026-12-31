import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/model-host-local/cordis')

it('the cordis entry exports the plugins and the credential service function, not the service definition', () => {
  const cordis = cordisEntry
  expect(Object.keys(cordis).sort()).toEqual([
    'ModelInstancesLocalPlugin',
    'ModelProfilesLocalPlugin',
    'createConfiguredModelRuntimeLocalPlugin',
    'createMemoryResultPushLedger',
    'createModelRequestPreparationPlugin',
    'createModelRuntimeLocalPlugin',
    'createModelSendStagePlugin',
    'createModelStreamLocalPlugin',
    'modelProviderCategoryPlugin',
    'serveModelCredential',
    'serveModelDecisionPreparation',
    'serveModelEmbeddingPreparation',
    'serveModelGenerationPreparation',
    'serveModelLiveCalls',
    'serveModelLivePreparation',
    'serveModelPreferences',
    'serveModelRerankPreparation',
  ])
})
