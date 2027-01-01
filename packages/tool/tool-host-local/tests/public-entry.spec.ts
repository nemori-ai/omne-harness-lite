import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as root from '@omne-harness/tool-host-local'
import {
  describeImport,
  memberPath,
  specifiersOf,
  walkModules,
  type ModuleKind,
} from './module-graph.ts'

it('root entry exports the local start coordinator, the host clock, the registry and Catalog (G7), the absent ports and the guard factories', () => {
  expect(Object.keys(root).sort()).toEqual([
    'DEFAULT_ENTRY_SOURCE_POLICY',
    'GUEST_FAILURE_FORMS',
    'GUEST_TOOL_CATEGORY',
    'GUEST_TOOL_GATE',
    'GUEST_TOOL_GATES',
    'GUEST_TOOL_PROGRAM_CALLS',
    'OWNER_ENDED',
    'SOURCE_ENTRY_SETTINGS',
    'START_COORDINATOR_OWNER',
    'START_GUARDS_DOMAIN_KEY',
    'TOOL_FORWARDING_OWNER',
    'TOOL_PRODUCT_OWNER',
    'TOOL_PROGRAM_OWNER',
    'askedModeOf',
    'callHostDomain',
    'commandStanding',
    'createAbsentToolPorts',
    'createEnvironmentResourceLedger',
    'createEnvironmentStateStore',
    'createFileComparers',
    'createLocalArgumentsCheck',
    'createLocalCallRecords',
    'createLocalEntrySources',
    'createLocalGrantVerifiers',
    'createLocalInvocationSource',
    'createLocalOperationIdentities',
    'createLocalProgramCalls',
    'createLocalReleaseDetails',
    'createLocalScheduledEnvironment',
    'createLocalStartCoordinator',
    'createLocalStartGuard',
    'createLocalTextResults',
    'createLocalToolBindingRegistry',
    'createLocalToolBindings',
    'createLocalToolBodySchemas',
    'createLocalToolCatalog',
    'createLocalToolClock',
    'createLocalToolControlSubjects',
    'createLocalToolCredentials',
    'createLocalToolForwarding',
    'createLocalToolLedgerGuards',
    'createLocalToolLoader',
    'createLocalToolResultDelivery',
    'createRetainedTerminalLedger',
    'forwardIntentOfCall',
    'guestEntrySource',
    'guestToolExecutorOf',
    'invocationSourceIdentities',
    'isGuestTool',
    'localArgumentLimits',
    'lostReason',
    'positionDigestOf',
    'retentionHostDomain',
    'startCoordinatorAdoption',
    'statedIntentOf',
    'tenantHostDomain',
    'toolProductHolder',
  ])
})

function forbiddenFromRoot(specifier: string): boolean {
  return (
    specifier === '@deepseek-ai/cordis' ||
    specifier.startsWith('@deepseek-ai/cordis/') ||
    /^@omne-harness\/[^/]+\/cordis$/u.test(specifier) ||
    /(^|\/)cordis(\.d)?\.(ts|js)$/u.test(specifier)
  )
}

describe('root entry has no Cordis', () => {
  const entries: readonly (readonly [ModuleKind, string])[] = [
    ['source', 'src/index.ts'],
    ['javascript', 'dist/index.js'],
    ['declaration', 'dist/index.d.ts'],
  ]
  it.each(entries)('in the %s graph from %s', (kind, entry) => {
    const graph = walkModules(memberPath(entry), kind)
    const forbidden = graph.imports.filter(edge => forbiddenFromRoot(edge.specifier))
    expect(forbidden.map(describeImport)).toEqual([])
    for (const file of graph.files) expect(file).not.toMatch(/[/\\]cordis(\.d)?\.(ts|js)$/u)
  })

  it('sees every import form that can load a module', () => {
    const text = [
      "import '@deepseek-ai/cordis'",
      "export * from './cordis.js'",
      "const d = await import('@omne-harness/tool-cordis-contract/cordis')",
    ].join('\n')
    expect(specifiersOf(text).filter(forbiddenFromRoot)).toEqual([
      '@deepseek-ai/cordis',
      './cordis.js',
      '@omne-harness/tool-cordis-contract/cordis',
    ])
  })
})

function forbiddenInSource(specifier: string): boolean {
  return forbiddenFromRoot(specifier) || /(^|\/)testing(\.d)?(\.ts|\.js)?$/u.test(specifier)
}

describe('production sources import no testing entry', () => {
  const sources = readdirSync(memberPath('src')).filter(file => file.endsWith('.ts'))

  it('has sources to check', () => {
    expect(sources.length).toBeGreaterThan(0)
  })

  it.each(sources)(
    'src/%s imports no testing entry and keeps Cordis in explicit assembly adapters',
    file => {
      const text = readFileSync(memberPath(`src/${file}`), 'utf8')
      const authorAdapter = [
        'contribute-tool.ts',
        'author-generations.ts',
        'cordis.ts',
        'cordis-host.ts',
        'cordis-bindings.ts',
        'runtime-cordis.ts',
        'runtime-composition.ts',
        'runtime-executor.ts',
        'runtime-records.ts',
        'runtime-facade.ts',
        'runtime-instances.ts',
        'runtime-environments.ts',
      ].includes(file)
      expect(
        specifiersOf(text).filter(
          specifier =>
            /(^|\/)testing(\.d)?(\.ts|\.js)?$/u.test(specifier) ||
            (!authorAdapter && forbiddenFromRoot(specifier)),
        ),
      ).toEqual([])
    },
  )

  it('sees a testing entry in every form of import that the walker reads', () => {
    const text = [
      "import { x } from '@omne-harness/tool/testing'",
      "export * from '@omne-harness/tool-contract/testing'",
      "const d = await import('./testing.ts')",
    ].join('\n')
    expect(specifiersOf(text).filter(forbiddenInSource)).toEqual([
      '@omne-harness/tool/testing',
      '@omne-harness/tool-contract/testing',
      './testing.ts',
    ])
  })
})
