import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { TransportFailure } from '@omne-harness/mcp-contract/provider'

const rootEntry = await import('@omne-harness/mcp-contract')
const providerEntry = await import('@omne-harness/mcp-contract/provider')
const testingEntry = await import('@omne-harness/mcp-contract/testing')

const BRAND_GUARDS = [
  'isActionName',
  'isAdoptionRevision',
  'isCatalogRevision',
  'isConnectionTarget',
  'isCorrelationKey',
  'isCredentialBinding',
  'isDefinitionDigest',
  'isEndpointHolding',
  'isEndpointName',
  'isGeneration',
  'isInstructionsDigest',
  'isMillis',
  'isProtocolVersion',
  'isRequestState',
  'isTaskId',
]

const DECISIONS = [
  'ABANDONED',
  'METHOD_NOT_FOUND',
  'NOT_SENT_FAILURE',
  'OFFERED_LEGACY_VERSION',
  'PROBE_REQUESTS',
  'PROGRAM_CALLS_SETTING',
  'RESENT_REQUESTS',
  'WIRE_LIMITS',
  'authorizationRequiredAnswerOf',
  'callAnswerOf',
  'callRequestOf',
  'cancelTaskRequest',
  'cancelsByNotification',
  'checksListingHeaders',
  'concludeAnswer',
  'concludeProbe',
  'discoverAuthorization',
  'discoverWith',
  'fallbackGetConclusionOf',
  'getTaskRequest',
  'getTaskResultRequest',
  'interpretAnswer',
  'isLegacyConnection',
  'legacyIdentityOf',
  'legacyInitializeParamsOf',
  'lineGoneAnswerOf',
  'listEventTypesRequest',
  'listSkillsRequest',
  'getSkillRequest',
  'readResourceRequest',
  'listActionsRequest',
  'listenEndOf',
  'listenEventOf',
  'listingPageOf',
  'notSentFailureOf',
  'notificationTextOf',
  'peerRequestAnswerOf',
  'readPeerMessage',
  'readerOf',
  'requestClassOf',
  'requestMetaOf',
  'requestTextOf',
  'responseTextOf',
  'retryVersionOf',
  'startAuthorizationDiscovery',
  'stopAnswerOf',
  'streamGoneAnswerOf',
  'taskAnswerOf',
  'taskReportOf',
  'unusableAnswerOf',
  'updateTaskRequest',
  'withOneResend',
]

const ROOT = [
  ...BRAND_GUARDS,
  ...DECISIONS,
  'FIRST_MODERN_PROTOCOL_VERSION',
  'LEGACY_PROTOCOL_VERSIONS',
  'OUTPUT_CHECK_FAILED',
  'STRUCTURED_CONTENT_MISSING',
  'classifyWireEvent',
  'authorizationChallengeOf',
  'authorizationDiscoveryOf',
  'clientEnvelopeOf',
  'credentialRefusalOf',
  'declaresEvents',
  'declaresSkills',
  'EVENTS_EXTENSION',
  'SKILLS_EXTENSION',
  'SKILL_BYTE_LIMIT',
  'SKILL_FILE_LIMIT',
  'judgeSkills',
  'readResourceContent',
  'readSkillEntry',
  'errorAnswerOf',
  'mcpRequestHeadersOf',
  'metadataCandidatesOf',
  'peerIdentityOf',
  'readDiscoverResult',
  'readEventType',
  'readEventPollAnswer',
  'readOccurrence',
  'eventParamHeadersOf',
  'eventStreamMessageOf',
  'eventPollAnswerOf',
  'pollEventsRequest',
  'readInitializeResult',
  'readListingPage',
  'readTaskAnswer',
  'readTaskReport',
  'withheldTools',
  'boundInstructions',
  'canonical',
  'catalogKeyOf',
  'classifyOutcome',
  'completeListing',
  'connectionKeyOf',
  'credentialRejectedAnswerOf',
  'digestDefinition',
  'isActionArgs',
  'lostSignIn',
  'markUnavailable',
  'mcpCategoryDisplay',
  'mcpEndpointBodyContract',
  'mcpEndpointGates',
  'INVOKE_GATE',
  'gateOfAction',
  'gatesOfEndpointBody',
  'governedGatesOf',
  'mergeListing',
  'parseEndpointBody',
  'peerAccountOf',
  'sameJson',
  'subscriptionArgumentsText',
  'toContentBlocks',
].sort()

const PROVIDER_TYPES = [
  'AdoptedEndpoint',
  'AdoptionView',
  'AuthorizationRecords',
  'CallRequest',
  'CallbackReceiver',
  'CatalogStore',
  'ClientAuthMethod',
  'ClientRegistration',
  'ConnectInput',
  'ConnectRefusal',
  'ConsumerAnswer',
  'ConsumerNotice',
  'ContinuationKey',
  'ContinuationRecords',
  'CredentialFailure',
  'CredentialRefusal',
  'CredentialUse',
  'EligibilityVerdict',
  'EventConsumer',
  'EventListingPage',
  'EventPollAnswer',
  'EventRecords',
  'EventRequest',
  'EventStreamMessage',
  'GapReason',
  'GrantConnector',
  'GrantFacts',
  'GrantKey',
  'GrantSecrets',
  'GrantStanding',
  'GrantState',
  'HoldingRows',
  'HttpCredentialHandle',
  'HttpPurpose',
  'KeptHolding',
  'ListenEnd',
  'ListenEvent',
  'ListenFilter',
  'ListingPage',
  'McpTransport',
  'McpTransportFactory',
  'OAuthAnswer',
  'OAuthBody',
  'OAuthFetch',
  'Occurrence',
  'PendingAuthorization',
  'ReceivedBatch',
  'RegistrationWay',
  'RetentionBounds',
  'SecretSlot',
  'SentCall',
  'StoredOccurrence',
  'SubscriptionKey',
  'SubscriptionRef',
  'SubscriptionRow',
  'SubscriptionState',
  'TaskAnswer',
  'TaskRecords',
  'TaskRow',
  'TaskRowKey',
  'TaskRowStep',
  'TerminationReason',
  'TransportFailure',
  'TransportMaterial',
  'UseEligibility',
  'WithheldReason',
]

const TESTING = [
  'NotApplicable',
  'TRANSPORT_TABLE',
  'cellsOf',
  'rowsOf',
  'transportCells',
  'actionNameOf',
  'adoptionRevisionOf',
  'classifyOutcomeCases',
  'connectionTargetOf',
  'correlationKeyOf',
  'credentialBindingOf',
  'endpointRefOf',
  'createMemoryAdoptionView',
  'createMemoryCatalogStore',
  'createMemoryContinuationRecords',
  'createMemoryCredentialUse',
  'createMemoryTaskRecords',
  'createMemoryAuthorizationRecords',
  'createMemoryGrantSecrets',
  'mcpAuthorizationRecordsConformance',
  'createMemoryEventRecords',
  'mcpEventRecordsConformance',
  'occurrenceOf',
  'sampleSubscription',
  'subscriptionKeyOf',
  'createMemoryEventConsumer',
  'mcpEventConsumerConformance',
  'subscriptionRefOf',
  'sampleGrant',
  'samplePending',
  'createMemoryUseEligibility',
  'createScriptedTransportFactory',
  'generationOf',
  'isNotApplicable',
  'jsonOf',
  'jsonTextOf',
  'mcpAdoptionViewConformance',
  'mcpCatalogStoreConformance',
  'mcpContinuationRecordsConformance',
  'mcpCredentialUseConformance',
  'mcpTaskRecordsConformance',
  'mcpTransportConformance',
  'mcpUseEligibilityConformance',
  'mergeListingCases',
  'millisOf',
  'peerIdentityOf',
  'protocolVersionOf',
  'requestStateOf',
  'revisionOf',
  'runConformanceCase',
  'sampleCatalogRecord',
  'taskIdOf',
].sort()

it('the root entry exports the values and pure functions of the contract', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(ROOT)
})

it('the provider entry exports port types only', () => {
  const provider = providerEntry as Record<string, unknown>
  expect(Object.keys(provider)).toEqual([])
})

it('the testing entry exports the conformance facilities', () => {
  const testing = testingEntry as Record<string, unknown>
  expect(Object.keys(testing).sort()).toEqual(TESTING)
})

function sourceOf(file: string): string {
  return withoutNoise(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'))
}

function withoutNoise(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/(^|[^:'"])\/\/[^\n]*/gu, '$1')
    .split('\n')
    .filter(line => line.trim() !== '' && line.trim() !== ';')
    .join('\n')
}

function relativeImports(text: string): readonly string[] {
  const pattern = /(?:\bfrom\s*|\bimport\s*\(?\s*)(["'])\.\/([^"']+)\1/gu
  return [...text.matchAll(pattern)].flatMap(match => (match[2] === undefined ? [] : [match[2]]))
}

function reached(entry: string): ReadonlySet<string> {
  const seen = new Set<string>()
  const pending = [entry]
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    for (const target of relativeImports(sourceOf(file))) pending.push(target)
  }
  return seen
}

it('the root and provider entries do not reach the testing modules', () => {
  for (const entry of ['index.ts', 'provider.ts']) {
    const files = [...reached(entry)]
    expect(files.length).toBeGreaterThan(1)
    expect(files.filter(file => file.startsWith('testing'))).toEqual([])
  }
})

it('no source file imports an MCP SDK or Cordis', () => {
  const files = [...reached('index.ts'), ...reached('provider.ts'), ...reached('testing.ts')]
  for (const file of new Set(files)) {
    expect(sourceOf(file)).not.toMatch(/["']@modelcontextprotocol\/|["']@deepseek-ai\/cordis/u)
  }
})

it('reads relative imports in either quote style and form', () => {
  const text = [
    "import { a } from './single.ts'",
    'export { b } from "./double.ts"',
    "import './bare.ts'",
    'const c = await import("./dynamic.ts")',
    "import { d } from '@omne-harness/other'",
  ].join('\n')
  expect(relativeImports(text)).toEqual(['single.ts', 'double.ts', 'bare.ts', 'dynamic.ts'])
})

function exportedNames(text: string): readonly string[] {
  const stars = [...text.matchAll(/\bexport\s+(?:type\s+)?\*/gu)].map(() => '*')
  const named = [...text.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}/gu)]
    .flatMap(match => (match[1] ?? '').split(','))
    .map(name => name.trim().replace(/^type\s+/u, ''))
    .filter(name => name !== '')
  return [...stars, ...named].sort()
}

function exportStatements(text: string): readonly string[] {
  return [...text.matchAll(/\bexport\b[^;]*?from\s*['"][^'"]+['"]|\bexport\b[^\n]*/gu)].map(
    match => match[0],
  )
}

it('reads star exports and inline type names as exports', () => {
  const text = [
    "export type * from './a.ts'",
    "export * from './b.ts'",
    "export { type C, D } from './c.ts'",
    "export type { E } from './e.ts'",
  ].join('\n')
  expect(exportedNames(text)).toEqual(['*', '*', 'C', 'D', 'E'])
})

it('the provider entry exports exactly the port type names', () => {
  expect(exportedNames(sourceOf('provider.ts'))).toEqual(PROVIDER_TYPES)
})

it('a not-sent (session-ended) of the provider entry carries no mark but session-ended (T1)', () => {
  const ended: TransportFailure = {
    kind: 'not-sent',
    cause: 'session-ended',
    unusable: 'session-ended',
  }
  const wrong: TransportFailure = {
    kind: 'not-sent',
    cause: 'session-ended',
    // @ts-expect-error only T8 S07 gives an ended session, and it ends the transport for session-ended
    unusable: 'stream-broken',
  }
  expect([ended.kind, wrong.kind]).toEqual(['not-sent', 'not-sent'])
})

it('the provider entry uses only the export type { … } from form', () => {
  const statements = exportStatements(sourceOf('provider.ts'))
  expect(statements.length).toBeGreaterThan(0)
  for (const statement of statements)
    expect(statement).toMatch(/^export type \{[^}]*\} from (["'])\.\/[^"']+\1;?$/u)
})

it('reads a module the way a mutation sandbox writes it', () => {
  const text = withoutNoise(
    [
      '// @ts-nocheck',
      '/* export * from "./hidden.ts" */',
      ';',
      "export type { A } from './a.ts'; // export * from './b.ts'",
      ';',
    ].join('\n'),
  )
  expect(exportedNames(text)).toEqual(['A'])
  expect(exportStatements(text)).toEqual(["export type { A } from './a.ts'"])
})
