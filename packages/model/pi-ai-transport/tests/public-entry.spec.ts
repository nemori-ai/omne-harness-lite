import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/pi-ai-transport')
const chatCompletionsEntry = await import('@omne-harness/pi-ai-transport/chat-completions')
const testingEntry = await import('@omne-harness/pi-ai-transport/testing')
const familyKitEntry = await import('@omne-harness/pi-ai-transport/family-kit')

it('the root entry exports the family table, the network resources factory, the transport factory, the engine endpoint guard, the record fact names and the wire prefix of a body as its only runtime values', () => {
  const root: object = rootEntry
  expect(Object.keys(root).toSorted()).toEqual([
    'PROTOCOLS',
    'RECORD_FACTS',
    'chatBindingsOf',
    'composeFamilies',
    'createNetworkResources',
    'createPiTransport',
    'defineFamily',
    'isBindingOf',
    'isEngineEndpoint',
    'isProviderEndpoint',
    'recordAdoption',
    'recordProvider',
    'relate',
    'replayFormatsOf',
    'wireBlocks',
  ])
})

it('the chat-completions entry exposes the shared binding, metering and reasoning APIs, and no provider', () => {
  const engine: object = chatCompletionsEntry
  expect(Object.keys(engine).toSorted()).toEqual([
    'ANCHORED_METHOD',
    'NO_CALIBRATION',
    'bindChatCompletions',
    'calibratedAmount',
    'calibratedDigest',
    'calibratedMethod',
    'createCalibratedMeter',
    'reasoningTextCodec',
    'unitExtras',
    'usageWithCacheWrites',
  ])
})

it('the subpath entry testing exports the fixture check, the reasoning round trip, the adoption fingerprint helpers and the product name scan', () => {
  const testing: object = testingEntry
  expect(Object.keys(testing).toSorted()).toEqual([
    'FIXTURE_FILES',
    'GATEWAY_END_MARKER',
    'GENERATION_PROMPTS',
    'OPENROUTER_ACCOUNTING',
    'TEST_DECODER_LIMITS',
    'TEST_EXECUTOR_LIMITS',
    'appendAdoptionFingerprints',
    'captureReadingRecords',
    'checkAdoptionFingerprints',
    'checkReasoningRoundTrips',
    'checkRecordFixtures',
    'dropResidueMember',
    'fingerprintConfig',
    'fixtureDirectory',
    'generationBody',
    'generationEncodeProblems',
    'jsonTree',
    'productNameUses',
    'readingRecordProblems',
    'reasoningRoundTrip',
    'renderFingerprints',
    'replayStream',
    'respaceThinking',
    'roundTripProblems',
    'sortedJsonText',
    'writeFingerprints',
  ])
})

it('the subpath entry family-kit exports what every gateway family declares with', () => {
  const kit: object = familyKitEntry
  expect(Object.keys(kit).toSorted()).toEqual([
    'NO_LENGTH',
    'O200K_PROXY_TOKENIZER',
    'SEED_PARAMETER',
    'VIDEO_DEADLINE_MS',
    'arr',
    'byteLimitOf',
    'chatRepresentation',
    'chatTextHooks',
    'chatUnitsOf',
    'componentAdoption',
    'countingBasis',
    'createGatewayMeter',
    'defineDecisionsFamily',
    'defineEmbeddingFamily',
    'defineGatewayFamily',
    'defineGenerationFamily',
    'defineLiveFamily',
    'defineRerankFamily',
    'documented',
    'measured',
    'memberOf',
    'notMeasured',
    'obj',
    'officialDecisionsProfilesOf',
    'officialEmbeddingProfilesOf',
    'officialGenerationProfilesOf',
    'officialLiveProfilesOf',
    'officialProfilesOf',
    'officialRerankProfilesOf',
    'optionalImageBytes',
    'ownParameter',
    'requestLimitsOf',
    'speedParameter',
    'str',
    'tileImageTokens',
    'turnUnits',
    'wordsParameter',
  ])
})

it('the engine internals are not reachable through the package exports', async () => {
  const internal = '@omne-harness/pi-ai-transport/chat-completions/request'
  await expect(import(internal)).rejects.toThrow()
})

it('the network resources handle shows only its close at run time', async () => {
  const { createNetworkResources } = rootEntry
  const network = createNetworkResources({ maxConnections: 1, idleConnectionTimeoutMs: 1_000 })
  try {
    expect(Object.keys(network)).toEqual(['close'])
    expect(Object.isFrozen(network)).toBe(true)
  } finally {
    await network.close()
  }
})
