import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/model-cordis-contract/cordis')

it('the cordis entry exports the service definitions with their keys, and no other value', () => {
  const cordis = cordisEntry as Record<string, unknown>
  const definitions = {
    ModelStreamReferencesService: 'modelStreamReferences',
    ModelStreamObservationService: 'modelStreamObservation',
    ModelClockService: 'modelClock',
    ModelCommandsService: 'modelCommands',
    ModelCredentialService: 'modelCredential',
    ModelDiagnosticsService: 'modelDiagnostics',
    ModelDispatchFactsService: 'modelDispatchFacts',
    ModelHostAuthorityService: 'modelHostAuthority',
    ModelInstanceHostService: 'modelInstanceHost',
    ModelInstancesService: 'modelInstances',
    ModelMediaSourceService: 'modelMediaSource',
    ModelLiveHandshakeService: 'modelLiveHandshake',
    ModelProductStoreService: 'modelProductStore',
    ModelPreferencesService: 'modelPreferences',
    ModelProfileMaintenanceService: 'modelProfileMaintenance',
    ModelProfilesService: 'modelProfiles',
    ModelPublicationAuthorityService: 'modelPublicationAuthority',
    ModelRequestPreparationService: 'modelRequestPreparation',
    ModelDecisionPreparationService: 'modelDecisionPreparation',
    ModelEmbeddingPreparationService: 'modelEmbeddingPreparation',
    ModelRerankPreparationService: 'modelRerankPreparation',
    ModelLivePreparationService: 'modelLivePreparation',
    ModelGenerationPreparationService: 'modelGenerationPreparation',
    ModelLiveCallsService: 'modelLiveCalls',
    ModelRetryPolicyService: 'modelRetryPolicy',
    ModelRuntimeService: 'modelRuntime',
    ModelSendBoundaryService: 'modelSendBoundary',
    ModelPreparationResourcesService: 'modelPreparationResources',
  }
  const keyName = (service: string) =>
    `${service[0]?.toLowerCase()}${service.slice(1, -'Service'.length)}Key`
  expect(Object.keys(cordis).sort()).toEqual(
    [
      ...Object.keys(definitions),
      ...Object.keys(definitions).map(keyName),
      'ModelResultReceiverConflictError',
      'createModelResultReceiverTable',
      'modelProvidersPoint',
    ].sort(),
  )
  for (const [service, key] of Object.entries(definitions)) {
    expect(cordis[keyName(service)], service).toBe(key)
  }
})
