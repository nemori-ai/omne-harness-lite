import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as agent from '@omne-harness/agent'
import { describeImport, memberPath, walkModules, type ModuleKind } from './module-graph.ts'

const testingEntry = await import('@omne-harness/agent/testing')

function forbidden(specifier: string): boolean {
  return (
    specifier === '@deepseek-ai/cordis' ||
    specifier.startsWith('@deepseek-ai/cordis/') ||
    /^@omne-harness\/[^/]+\/cordis$/u.test(specifier) ||
    /^@omne-harness\/agent-(cordis-contract|host-local)(\/|$)/u.test(specifier) ||
    /^@omne-harness\/tool(\/|$)/u.test(specifier)
  )
}

it('root entry exports the loop engine, the official loop definition and the two reads of a loop as it is shown, the producer receivers, the action and Tool qualification reads, the custody evidence, the tool request material and the telemetry facade; construction shapes are types', () => {
  expect(Object.keys(agent).sort()).toEqual([
    'AGENT_CONSUMER_OWNER',
    'LIVE_LOOP',
    'OFFICIAL_LOOP',
    'OFFICIAL_LOOPS',
    'actionPositionExecution',
    'agentModelDeliverySchema',
    'agentPassSegments',
    'agentToolDeliverySchema',
    'askingCallOf',
    'askingMessageOf',
    'createAgentActionQualification',
    'createAgentCompactionCustodyEvidence',
    'createAgentCustodyEvidence',
    'createAgentModelReceiver',
    'createAgentTelemetry',
    'createAgentToolReceiver',
    'createDetachedNestedAdmission',
    'createLoopRuntime',
    'createModelReceiverState',
    'createToolReceiverState',
    'decodeAgentToolDeliveryMaterial',
    'nextLoop',
    'officialLoop',
    'pinnedLoop',
    'readModelDeliveryMaterial',
    'readToolDeliveryMaterial',
    'replyMessageId',
    'toolRequestMaterial',
  ])
})

it('testing entry exports the memory Journal, the scripted doubles, the clock, the assembly and a Model call waiting with no loop', () => {
  const testing = testingEntry
  expect(Object.keys(testing).sort()).toEqual([
    'TEST_OWNER',
    'createManualAgentClock',
    'createMemoryAgentJournal',
    'createModelReceiverFixture',
    'createScriptedAccessCheck',
    'createScriptedActionAdmission',
    'createScriptedDecisionCards',
    'createScriptedExtensions',
    'createScriptedMaterials',
    'createScriptedMessageHandoff',
    'createScriptedModelSelection',
    'createScriptedReads',
    'createScriptedRequestPreparation',
    'createScriptedToolRuntime',
    'createTableAdoptions',
    'createTableConditions',
    'createTestAgentDependencies',
    'createToolReceiverFixture',
    'openWaitingModelCall',
    'readyPreparation',
    'testAdoption',
    'testEvidence',
    'testModelRequest',
    'testToolDefinition',
  ])
})

describe('implementation has no Cordis', () => {
  const entries: readonly (readonly [ModuleKind, string])[] = [
    ['source', 'src/index.ts'],
    ['javascript', 'dist/index.js'],
    ['declaration', 'dist/index.d.ts'],
    ['source', 'src/testing/index.ts'],
    ['javascript', 'dist/testing/index.js'],
    ['declaration', 'dist/testing/index.d.ts'],
  ]
  it.each(entries)('in the %s graph from %s', (kind, entry) => {
    const graph = walkModules(memberPath(entry), kind)
    expect(graph.imports.filter(edge => forbidden(edge.specifier)).map(describeImport)).toEqual([])
    expect([...graph.files].filter(file => /[/\\]tests[/\\]/u.test(file))).toEqual([])
    if (!entry.includes('testing')) {
      expect(
        graph.imports
          .filter(
            edge => edge.specifier.includes('testing') || edge.specifier.startsWith('node:assert'),
          )
          .map(describeImport),
      ).toEqual([])
    }
  })

  it('depends on the contract packages and on neither Cordis, a Cordis or host Agent package, nor the Tool implementation', () => {
    const manifest = JSON.parse(readFileSync(memberPath('package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    expect(manifest.dependencies).toEqual({
      '@omne-harness/agent-contract': 'workspace:*',
      '@omne-harness/canonical-json': 'workspace:*',
      '@omne-harness/content-block': 'workspace:*',
      '@omne-harness/legal-identity': 'workspace:*',
      '@omne-harness/model-contract': 'workspace:*',
      '@omne-harness/operation-result': 'workspace:*',
      '@omne-harness/telemetry-contract': 'workspace:*',
      '@omne-harness/tool-contract': 'workspace:*',
    })
    const declared = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ]
    expect(declared.filter(forbidden)).toEqual([])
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
