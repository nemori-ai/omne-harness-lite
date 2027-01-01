import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as tool from '@omne-harness/tool-contract'
import {
  describeImport,
  memberPath,
  specifiersOf,
  walkModules,
  type ModuleKind,
} from './module-graph.ts'

const providerEntry = await import('@omne-harness/tool-contract/provider')
const bindingEntry = await import('@omne-harness/tool-contract/binding')
const testingEntry = await import('@omne-harness/tool-contract/testing')

it('exports on the root only the names members outside the Tool group import, and their closure', () => {
  expect(Object.keys(tool).sort()).toEqual([
    'COMMAND_CALL_MAX_BYTES',
    'IMPLICIT_TOOL_GATE',
    'INTENT_MAX_BYTES',
    'REACH_GATE',
    'backgroundCallsBlock',
    'backgroundCallsSchema',
    'callLabel',
    'commandCallSchema',
    'commandGateOf',
    'commandGatesOf',
    'commandMenu',
    'commandStandingOf',
    'declaredReturn',
    'decodeCommandCallText',
    'decodeResidentKey',
    'decodeToolCallId',
    'decodeToolOperationId',
    'describeCall',
    'describeCommandCallRejection',
    'directoryVisitsOf',
    'encodeResidentKey',
    'encodeToolInvocationRef',
    'encodeToolOperationRef',
    'isReadOnlyCall',
    'judgeToolDelivery',
    'mainRootOf',
    'pinnedFiles',
    'pinnedRoots',
    'programToolsOf',
    'projectResidentReferences',
    'reachGateOf',
    'readSecretReference',
    'readToolOperationRef',
    'releaseRowsOf',
    'residentToolFacts',
    'resolveToolInvocationRef',
    'resolveToolOperationRef',
    'secretReference',
    'selectCommandText',
    'standInDefinition',
    'startsAsSecretReference',
    'toolAssetBody',
    'toolBodyContract',
    'toolCategoryDisplay',
    'toolConsequenceOf',
    'toolDeclarationOf',
    'toolGatesOf',
    'toolsCapabilityOf',
    'unmetConditions',
  ])
})

it('exports the provider protocol on the provider entry, and no name on both entries', () => {
  const provider = providerEntry
  expect(Object.keys(provider).sort()).toEqual([
    'CHECKPOINT_STATE_MAX_BYTES',
    'CLOSED_RESULT_MAX_BYTES',
    'COMMAND_CALL_ENCODINGS',
    'DEFAULT_RELEASE_DETAIL_POLICY',
    'FILE_TOUCH_LIMIT',
    'NOTE_MAX_CHARS',
    'OUTPUT_BODY_KEY',
    'PERSON_TEXT_MAX_BYTES',
    'PREVIEW_MAX_CHARS',
    'PROGRAM_FAILURE',
    'PROGRAM_RUN_CAPABILITY',
    'SCRIPT_EXECUTOR',
    'SCRIPT_MODULE',
    'SCRIPT_TOOL_FILE',
    'TOOL_BRIEF_MAX',
    'TOOL_ENTRY_SOURCES_POINT',
    'TOOL_FILE_COMPARERS_POINT',
    'TOOL_IDENTITY_MAX_LENGTH',
    'TOOL_REFERENCE_MAX_LENGTH',
    'ToolCallError',
    'WAIT_REQUEST_MAX_BYTES',
    'WAIT_RESPONSE_MAX_BYTES',
    'actionPreview',
    'argumentProblems',
    'argumentsRefusedText',
    'attachProgramTools',
    'attachToolsCapability',
    'authorDecision',
    'callContextOf',
    'callFailureText',
    'checkScriptArguments',
    'commandAddedModalities',
    'commandArguments',
    'commandCutsSlices',
    'commandExample',
    'commandGuide',
    'commandSignature',
    'createDefaultParameterCodec',
    'decodeCommandCall',
    'decodeToolBodyId',
    'decodeToolCursor',
    'decodeToolDeliveryId',
    'decodeToolInstanceId',
    'decodeToolInstant',
    'decodeToolInvocationRef',
    'decodeToolOperationRef',
    'decodeToolResultVersion',
    'decodeToolRevision',
    'decodeToolWaitId',
    'defaultResultPolicy',
    'defaultResultPolicyAdoption',
    'defaultResultPolicyRules',
    'defineCommandTool',
    'defineFunctionTool',
    'defineToolOperation',
    'defineToolWaitContract',
    'deriveDefinition',
    'describeCommandArgumentsRejection',
    'describedAdoption',
    'encodeCommandCall',
    'endOfPosition',
    'endOfTerminal',
    'evaluateToolAvailability',
    'fixToolRequest',
    'fixedRequestReference',
    'foldResident',
    'functionsSignature',
    'given',
    'inReachOf',
    'intentFault',
    'isPersonText',
    'isProgramCall',
    'isProgramName',
    'isProgramSettled',
    'isToolBrief',
    'isToolFileTouches',
    'isToolSourcePrefix',
    'isToolSourceSuspension',
    'judgeCommittedToolResult',
    'judgeConsumerRef',
    'judgeFileComparison',
    'judgeFixedToolRequest',
    'judgeHandoff',
    'judgeImplementationFacts',
    'judgePreparationFact',
    'judgeReleaseDescription',
    'judgeReleaseTarget',
    'judgeToolArguments',
    'judgeToolCall',
    'judgeToolDefinition',
    'judgeToolInvokeRequest',
    'judgeToolSourceListing',
    'judgeToolState',
    'manifestOf',
    'markProgramCall',
    'namesDefinition',
    'needsIntent',
    'owesDisposal',
    'ownerOf',
    'personBlocks',
    'planAdoption',
    'presentTool',
    'previewedLine',
    'programCallRefusal',
    'programFunctions',
    'programSignature',
    'projectToolBackgroundCalls',
    'projectToolResult',
    'readScriptConstruction',
    'readToolInvocationRef',
    'refreshAvailability',
    'renderToolResult',
    'returnGuide',
    'returnSummary',
    'sameBindingKey',
    'sameShape',
    'sameSourceLayer',
    'schemaType',
    'scriptConstructionOf',
    'scriptParametersSchema',
    'scriptToolAuthoring',
    'scriptToolImpact',
    'scriptToolLayout',
    'scriptToolPlace',
    'segmentContextOf',
    'sha256Hex',
    'shapeOf',
    'signBodyPermit',
    'tellsOfChange',
    'toolAvailabilityOf',
    'toolAvailabilityReference',
    'toolBackgroundSource',
    'toolCallLabel',
    'toolInvokeRequestOf',
    'toolSourcePrefixProblem',
    'toolStreamCallCodec',
    'toolUsageOf',
    'verifyBodyPermit',
  ])
  for (const name of Object.keys(provider)) expect(Object.keys(tool)).not.toContain(name)
})

it('exports every type name from exactly one of the root and provider entries', () => {
  const names = (entry: string) =>
    [...readFileSync(memberPath(entry), 'utf8').matchAll(/export (?:type )?\{([^}]*)\}/gu)]
      .flatMap(match => (match[1] as string).split(','))
      .map(name => name.trim())
      .filter(name => name.length > 0)
  const rootNames = names('src/index.ts')
  const providerNames = names('src/provider.ts')
  expect(rootNames.length).toBeGreaterThan(0)
  expect(new Set(rootNames).size).toBe(rootNames.length)
  expect(new Set(providerNames).size).toBe(providerNames.length)
  expect(rootNames.filter(name => providerNames.includes(name))).toEqual([])
})

it('keeps the readers of the author off the root and on the binding entry', () => {
  expect(Object.keys(tool)).not.toContain('readToolOperation')
  expect(Object.keys(tool)).not.toContain('readToolRegistration')
  const provider = providerEntry
  expect(Object.keys(provider)).not.toContain('readToolOperation')
  expect(Object.keys(provider)).not.toContain('readToolRegistration')
  const binding = bindingEntry
  expect(Object.keys(binding).sort()).toEqual([
    'readOwnSlot',
    'readToolOperation',
    'readToolRegistration',
  ])
})

it('reads an own property on the binding entry without running a getter', () => {
  const { readOwnSlot } = bindingEntry
  let ran = false
  const value = Object.create(
    { inherited: 1 },
    {
      data: { value: 'x', enumerable: true },
      getter: {
        get: () => {
          ran = true
          return 'y'
        },
      },
    },
  ) as object
  expect(readOwnSlot(value, 'data')).toEqual({ kind: 'value', value: 'x' })
  expect(readOwnSlot(value, 'getter')).toEqual({ kind: 'accessor' })
  expect(readOwnSlot(value, 'inherited')).toEqual({ kind: 'absent' })
  expect(ran).toBe(false)
})

it('exports the conformance suites and the non-durable doubles on the testing entry only', () => {
  const testing = testingEntry
  expect(Object.keys(testing).sort()).toEqual([
    'NotApplicable',
    'checkReleaseDescription',
    'clockAnswers',
    'completedFinal',
    'completedFinalEnvelope',
    'completionOf',
    'createManualInstantClock',
    'createMemoryToolBodyStore',
    'createMemoryToolClock',
    'createMemoryToolDecisionBridge',
    'createMemoryToolEntrySource',
    'createMemoryToolEnvironment',
    'createMemoryToolExecutorBinding',
    'createMemoryToolResourceResponses',
    'createMemoryToolResultReceiver',
    'createMemoryToolStartAuthority',
    'crossTenantAnswers',
    'decisionBridgeAnswers',
    'environmentAnswers',
    'executorBindingAnswers',
    'finalAnswer',
    'instantAt',
    'isNotApplicable',
    'isProgress',
    'memoryToolBodyStoreFixture',
    'memoryToolClockFixture',
    'memoryToolDecisionBridgeFixture',
    'memoryToolEnvironmentFixture',
    'memoryToolExecutorBindingFixture',
    'memoryToolResourceResponsesFixture',
    'memoryToolResultReceiverFixture',
    'memoryToolStartAuthorityFixture',
    'memoryToolStartFenceFixture',
    'ordinaryReturnFixture',
    'resendRecalls',
    'resourceResponsesAnswers',
    'runConformanceCase',
    'startAuthorityAnswers',
    'structuredReturnFixture',
    'testingCallLabel',
    'testingSourceEntry',
    'testingTenant',
    'testingTenantText',
    'testingWorkspace',
    'toolBodyStoreConformance',
    'toolClockConformance',
    'toolCredentialsConformance',
    'toolDecisionBridgeConformance',
    'toolEntrySourceConformance',
    'toolEnvironmentAllocationConformance',
    'toolEnvironmentConformance',
    'toolExecutorBindingConformance',
    'toolResourceResponsesConformance',
    'toolResultReceiverConformance',
    'toolStartAuthorityConformance',
    'toolStartFenceConformance',
  ])
  const provider = providerEntry
  for (const name of Object.keys(testing)) {
    expect(Object.keys(tool)).not.toContain(name)
    expect(Object.keys(provider)).not.toContain(name)
  }
})

it('declares every non-durable double as durability none', () => {
  const testing = testingEntry
  const doubles = [
    testing.createMemoryToolClock(),
    testing.createMemoryToolDecisionBridge(),
    testing.createMemoryToolEnvironment(),
    testing.createMemoryToolExecutorBinding(),
    testing.createMemoryToolResourceResponses(),
    testing.createMemoryToolStartAuthority(),
  ]
  for (const double of doubles) expect(double.durability).toBe('none')
})

it.each(['src/index.ts', 'dist/index.d.ts', 'src/provider.ts', 'dist/provider.d.ts'])(
  'names neither reader nor slot type in the entry %s',
  entry => {
    const root = readFileSync(memberPath(entry), 'utf8')
    expect(root).not.toMatch(
      /\breadTool(Operation|Registration)\b|\bTool(Operation|Registration)Slot\b/u,
    )
  },
)

const toolMember = /^@omne-harness\/tool(-cordis-contract|-host-local)?(\/|$)/u

function forbiddenFromRoot(specifier: string): boolean {
  return (
    specifier === '@deepseek-ai/cordis' ||
    specifier.startsWith('@deepseek-ai/cordis/') ||
    /^@omne-harness\/[^/]+\/cordis$/u.test(specifier) ||
    toolMember.test(specifier) ||
    /(^|\/)cordis(\.d)?\.(ts|js)$/u.test(specifier)
  )
}

describe('contract package depends on no Tool member', () => {
  it('lists neither Cordis nor another Tool package in its manifest', () => {
    const manifest = JSON.parse(readFileSync(memberPath('package.json'), 'utf8')) as {
      exports: Record<string, unknown>
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    const declared = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ]
    expect(
      declared.filter(name => toolMember.test(name) || name.startsWith('@deepseek-ai/')),
    ).toEqual([])
    expect(Object.keys(manifest.exports)).not.toContain('./cordis')
  })

  it('has no Cordis in its production install closure', () => {
    expect(routesToCordis(memberPath('.'), [])).toEqual([])
  })
})

function routesToCordis(directory: string, route: readonly string[]): string[][] {
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
  }
  return Object.entries(manifest.dependencies ?? {}).flatMap(([name, range]) => {
    if (name === '@deepseek-ai/cordis') return [[...route, name]]
    if (!range.startsWith('workspace:') || route.includes(name)) return []
    return routesToCordis(realpathSync(join(directory, 'node_modules', name)), [...route, name])
  })
}

describe('root, provider, binding and testing entries have no Cordis', () => {
  const entries: readonly (readonly [ModuleKind, string])[] = [
    ['source', 'src/index.ts'],
    ['javascript', 'dist/index.js'],
    ['declaration', 'dist/index.d.ts'],
    ['source', 'src/provider.ts'],
    ['javascript', 'dist/provider.js'],
    ['declaration', 'dist/provider.d.ts'],
    ['source', 'src/binding.ts'],
    ['javascript', 'dist/binding.js'],
    ['declaration', 'dist/binding.d.ts'],
    ['source', 'src/testing.ts'],
    ['javascript', 'dist/testing.js'],
    ['declaration', 'dist/testing.d.ts'],
  ]
  it.each(entries)('in the %s graph from %s', (kind, entry) => {
    const graph = walkModules(memberPath(entry), kind)
    expect(graph.files.size).toBeGreaterThan(1)
    const forbidden = graph.imports.filter(edge => forbiddenFromRoot(edge.specifier))
    expect(forbidden.map(describeImport)).toEqual([])
    for (const file of graph.files) expect(file).not.toMatch(/[/\\]cordis(\.d)?\.(ts|js)$/u)
  })

  it('sees every import form that can load a module', () => {
    const text = [
      "import '@deepseek-ai/cordis'",
      "import type { Context } from 'a-type'",
      "export { x } from './b.js'",
      "export * from 'c'",
      "const d = await import('@omne-harness/tool-host-local/cordis')",
    ].join('\n')
    expect(specifiersOf(text)).toEqual([
      '@deepseek-ai/cordis',
      'a-type',
      './b.js',
      'c',
      '@omne-harness/tool-host-local/cordis',
    ])
  })
})
