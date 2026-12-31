import { fileURLToPath } from 'node:url'
import ts from '@typescript/typescript6'
import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/model-contract')
const providerEntry = await import('@omne-harness/model-contract/provider')

const packageDirectory = fileURLToPath(new URL('..', import.meta.url))

function exportedNames(declaration: string): string[] {
  const path = `${packageDirectory}dist/${declaration}`
  const program = ts.createProgram([path], { noEmit: true, skipLibCheck: true, types: [] })
  const checker = program.getTypeChecker()
  const file = program.getSourceFile(path)
  const module = file === undefined ? undefined : checker.getSymbolAtLocation(file)
  if (module === undefined) throw new Error(`${path} is not a built module declaration`)
  return checker
    .getExportsOfModule(module)
    .map(symbol => symbol.name)
    .sort()
}

it('the root entry exports exactly the runtime values of the consumer face', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    [
      'KIND_TRAITS',
      'MODEL_IDENTITY_MAX_LENGTH',
      'MODEL_KINDS',
      'isModelKind',
      'MODEL_IDENTITY_PREFIXES',
      'CACHE_LOSSES',
      'DECLARED_CHANGES',
      'OWN_CHANGES',
      'EFFORT_CHANGED',
      'WIRE_LAYERS',
      'chainOf',
      'DECISION_REPRESENTATION',
      'EMBEDDING_FORMS',
      'EMBEDDING_REPRESENTATION',
      'RERANK_REPRESENTATION',
      'chosenDimensions',
      'embeddingProblems',
      'embeddingsBlock',
      'embeddingsOf',
      'embeddingsShown',
      'floatsOf',
      'formNamedEmbedding',
      'formNamedRerank',
      'isFile',
      'judgeEmbeddingAsk',
      'judgeRerankAsk',
      'mediaOf',
      'packVector',
      'rankingBlock',
      'rankingOf',
      'rerankProblems',
      'similarityOf',
      'DECISION_GUIDANCE',
      'NAMED_CALL_PARAMETERS',
      'CONVERSATION_REQUEST_PARAMETERS',
      'askedParameters',
      'GENERATION_MEDIA',
      'GENERATION_OUTPUTS',
      'GENERATION_PARAMETERS',
      'GENERATION_REPRESENTATION',
      'GENERATION_SOURCES',
      'GENERATION_TASKS',
      'generationExample',
      'generationGuideProblems',
      'nearestGenerationExample',
      'generationPairs',
      'inlineTaken',
      'generationRuleText',
      'generationTaken',
      'judgeGeneration',
      'generationInputOf',
      'generationMediaOf',
      'generationReference',
      'judgeGenerationMedia',
      'LIVE_NOT_OPENED',
      'LIVE_REPRESENTATION',
      'MODEL_REFERENCE_MAX_LENGTH',
      'REASONING_EFFORTS',
      'accountUndelivered',
      'decisionAnswersBlock',
      'decisionAnswersOf',
      'judgeDecisionAsk',
      'formNamedChat',
      'formNamedDecision',
      'formNamedGeneration',
      'formNamedLive',
      'namedCallEnd',
      'namedCallProducts',
      'namedCallReply',
      'outputMisfit',
      'outputSchemaDefect',
      'outputValueOf',
      'readOutputSchema',
      'applyModelStreamDelta',
      'compareOutputCursors',
      'costLookupOf',
      'JOB_DEADLINE_DIAGNOSTIC',
      'lateProductsOf',
      'decodeDispatchId',
      'decodeModelCallId',
      'decodeModelDiagnosticCursor',
      'decodeModelDiagnosticId',
      'decodeModelInstanceId',
      'decodeModelInvocationRef',
      'decodeModelOperationId',
      'decodeModelOutputV1',
      'decodeProviderName',
      'decodeOutputCursor',
      'decodeResultVersion',
      'decodeRevision',
      'deriveGuardControlOperation',
      'diffModelStream',
      'growingContentOf',
      'readGrowingContent',
      'askedDispatches',
      'dispatchSend',
      'encodeModelInvocationRef',
      'encodeModelOutputV1',
      'EMPTY_FINISH',
      'faultIsTransient',
      'faultProblem',
      'profileProblems',
      'defaultFrames',
      'videoFragmentOf',
      'videoReadingArguments',
      'videoReadingOf',
      'readVideoReadBlocks',
      'videoReadHeader',
      'LIMIT_METRICS',
      'OVER_LIMIT_METRICS',
      'mediaLimitMetric',
      'isNativeFileType',
      'isProfileOf',
      'assembledContent',
      'chatNeedOf',
      'BYTES_PER_OUTPUT_TOKEN',
      'OUTPUT_TOKEN_BUDGET_KEY',
      'outputCapOf',
      'outputTokenBudgetBindings',
      'outputTokenBudgetDescriptor',
      'outputTokenBudgetOf',
      'outputTokenBudgetSchema',
      'meetsNeed',
      'isReasoningEffort',
      'reasoningEffortOf',
      'supportedReasoningEfforts',
      'judgeModelDelivery',
      'receiptMismatch',
      'judgeModelParameters',
      'judgeToolDeclarations',
      'profileResolutionValue',
      'projectModelOutputV1',
      'readProfileResolution',
      'replaySourceCall',
      'resolveModelInvocationRef',
    ].sort(),
  )
})

it('the provider entry exports exactly the runtime values of the provider protocol, and none of the root', () => {
  const provider = providerEntry as Record<string, unknown>
  expect(Object.keys(provider).sort()).toEqual(
    [
      'MODEL_INPUT_LIMITS',
      'MODEL_SEND',
      'compareRevisions',
      'continuedMessages',
      'decodeModelOperationRef',
      'decodeReadId',
      'encodeModelOperationRef',
      'judgeAdmit',
      'judgeFixedModelRequest',
      'isJudgedModelRequest',
      'isJudgedModelMessage',
      'judgeModelMessage',
      'judgeStoredModelRequest',
      'countTexts',
      'isUnreadable',
      'unreadableRow',
      'judgeModelRequest',
      'supplyOf',
      'judgeReplayDeclaration',
      'projectReplay',
      'readCredentialLayer',
      'messagesWitness',
      'requestHead',
      'requestRepresentation',
      'resolveModelOperationRef',
      'selectCredentialLayer',
      'witnessed',
    ].sort(),
  )
  const root = rootEntry as Record<string, unknown>
  for (const name of Object.keys(provider)) expect(Object.keys(root)).not.toContain(name)
})

it('exports every name, type or value, from exactly one of the root and provider entries', () => {
  const root = exportedNames('index.d.ts')
  const provider = exportedNames('provider/index.d.ts')
  expect(root.length).toBeGreaterThan(0)
  expect(provider.length).toBeGreaterThan(0)
  expect(new Set(root).size).toBe(root.length)
  expect(new Set(provider).size).toBe(provider.length)
  expect(root.filter(name => provider.includes(name))).toEqual([])
})

it('keeps the testing and conformance names off the provider entry', () => {
  const provider = exportedNames('provider/index.d.ts')
  const testing = exportedNames('testing/index.d.ts')
  const conformance = exportedNames('conformance/index.d.ts')
  expect(provider.filter(name => testing.includes(name))).toEqual([])
  expect(provider.filter(name => conformance.includes(name))).toEqual([])
  const runtime = providerEntry
  expect(Object.keys(runtime)).not.toContain('createScriptedModelProvider')
  expect(Object.keys(runtime)).not.toContain('checkModelProviderConformance')
})

it('publishes the new projection, credential and stream names only from their designated entry', () => {
  const entries = {
    root: exportedNames('index.d.ts'),
    provider: exportedNames('provider/index.d.ts'),
    testing: exportedNames('testing/index.d.ts'),
    conformance: exportedNames('conformance/index.d.ts'),
  }
  const expected = {
    root: [
      'CredentialLayer',
      'decodeProviderName',
      'encodeModelOutputV1',
      'decodeModelOutputV1',
      'projectModelOutputV1',
      'ModelOutputV1',
      'ModelOutputV1Snapshot',
      'ModelOutputV1Delta',
      'ModelOutputV1Failure',
    ],
    provider: ['CredentialLayerQuery', 'CredentialFailure', 'selectCredentialLayer'],
    testing: [
      'createScriptedCredentialPort',
      'ScriptedCredentialPort',
      'ScriptedCredentialPortOptions',
      'ScriptedCredentialProvider',
    ],
    conformance: [
      'checkCredentialPortConformance',
      'CREDENTIAL_CONFORMANCE_OBLIGATIONS',
      'CredentialConformanceControls',
      'CredentialConformanceSubject',
      'CredentialConformanceObligation',
      'CredentialConformanceResult',
      'CredentialConformanceReport',
      'CredentialConformanceOptions',
      'CredentialTarget',
      'checkModelStreamConformance',
      'ModelStreamConformanceInput',
      'ModelStreamConformanceSubject',
      'ModelStreamConformanceControls',
      'ModelStreamConformanceResult',
      'ModelStreamConformanceReport',
    ],
  }
  for (const [entry, names] of Object.entries(expected)) {
    for (const name of names)
      expect(
        Object.entries(entries)
          .filter(([, exports]) => exports.includes(name))
          .map(([owner]) => owner),
        name,
      ).toEqual([entry])
  }
  const names = Object.values(entries).flat()
  expect(new Set(names).size).toBe(names.length)
})
