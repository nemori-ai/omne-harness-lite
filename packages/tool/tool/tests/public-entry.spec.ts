import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as tool from '@omne-harness/tool'
import { describeImport, memberPath, walkModules, type ModuleKind } from './module-graph.ts'

const testingEntry = await import('@omne-harness/tool/testing')

function forbidden(specifier: string): boolean {
  return (
    specifier === '@deepseek-ai/cordis' ||
    specifier.startsWith('@deepseek-ai/cordis/') ||
    /^@omne-harness\/[^/]+\/cordis$/u.test(specifier) ||
    /^@omne-harness\/tool-(cordis-contract|host-local)(\/|$)/u.test(specifier)
  )
}

it('root entry exports the independent execution functions, the ledger, the runtime factory and the two host-record checks', () => {
  expect(Object.keys(tool).sort()).toEqual([
    'CALL_RECORD_KEY',
    'INITIAL_REVISION',
    'USAGE_PAGE_MAX',
    'USAGE_WORKS_MAX',
    'acceptedRelation',
    'awaitsFinal',
    'backgroundAllowed',
    'canonicalDigest',
    'canonicalJson',
    'checkToolResultBody',
    'closedToPrograms',
    'createIndependentToolScope',
    'createToolAccounts',
    'createToolBodyScope',
    'createToolDriver',
    'createToolFactAcknowledgementGuard',
    'createToolForwardRuntime',
    'createToolLedger',
    'createToolMessageResultCodec',
    'createToolPositions',
    'createToolProgramRuntime',
    'createToolResultReader',
    'createToolRuntime',
    'createToolRuntimeFacade',
    'createToolSweep',
    'encodeToolCanonical',
    'executeTool',
    'hostKey',
    'inConsumerScope',
    'isTenantShape',
    'laterRunDelayMs',
    'observeToolLedgerCommit',
    'pageToolResult',
    'recordKey',
    'resultWithData',
    'routeToolDecisions',
    'settleLostExecution',
    'shownResultBytes',
    'toolLedgerAdoption',
    'toolRuntimeAdoption',
    'usageFactOf',
  ])
})

it('testing entry exports the non-durable store, the access table double and its guard suite, and the dependency assembly', () => {
  const testing = testingEntry
  expect(Object.keys(testing).sort()).toEqual([
    'TEST_SOURCE_OWNER',
    'createMemoryToolBodies',
    'createMemoryToolContent',
    'createMemoryToolLedgerStore',
    'createMemoryToolLedgerStoreFixture',
    'createTableToolAccess',
    'createTestInvocationSource',
    'createTestResultChannels',
    'createTestToolDependencies',
    'createTestToolIdentities',
    'toolAccessGuardConformance',
    'toolLedgerStoreCompositionConformance',
    'toolLedgerStoreConformance',
  ])
})

describe('implementation has no Cordis', () => {
  const entries: readonly (readonly [ModuleKind, string])[] = [
    ['source', 'src/index.ts'],
    ['javascript', 'dist/index.js'],
    ['declaration', 'dist/index.d.ts'],
    ['source', 'src/testing.ts'],
    ['javascript', 'dist/testing.js'],
    ['declaration', 'dist/testing.d.ts'],
  ]
  it.each(entries)('in the %s graph from %s', (kind, entry) => {
    const graph = walkModules(memberPath(entry), kind)
    expect(graph.imports.filter(edge => forbidden(edge.specifier)).map(describeImport)).toEqual([])
    expect([...graph.files].filter(file => /[/\\]tests[/\\]/u.test(file))).toEqual([])
    if (entry.includes('index.')) {
      expect(
        graph.imports
          .filter(
            edge => edge.specifier.includes('testing') || edge.specifier.startsWith('node:assert'),
          )
          .map(describeImport),
      ).toEqual([])
    }
  })

  it('depends on the contract package and on neither Cordis nor a Cordis Tool package', () => {
    const manifest = JSON.parse(readFileSync(memberPath('package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    expect(manifest.dependencies).toMatchObject({ '@omne-harness/tool-contract': 'workspace:*' })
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
