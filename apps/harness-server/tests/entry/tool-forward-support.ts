import {
  createLocalArgumentsCheck,
  type LocalToolBindingRegistry,
  type LocalToolCatalogViewSource,
} from '@omne-harness/tool-host-local'
import { succeed } from '@omne-harness/operation-result'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import {
  decodeToolCallId,
  type FixedToolRequest,
  type ToolCatalog,
} from '@omne-harness/tool-contract'
import { deriveDefinition, judgeToolDefinition } from '@omne-harness/tool-contract/provider'
import { sessionWorkIssuerOf } from '../../src/entry/principals.ts'
import { releaseOf } from '../../src/entry/tool-release.ts'
import { governanceOf } from '../../src/entry/tool-release-manifest.ts'
import { RELEASE_REQUEST_CONTEXT, runToolScope } from '../../src/rows/tool-runtime/scope.ts'
import { releaseFixture, TEST_CONSTRUCTION, tree } from '../rows/tool-host/support.ts'
import { fixtureTenant, okOf } from './support.ts'

type ToolName = keyof typeof TEST_CONSTRUCTION | 'ToyEcho'

export async function forwardWorld() {
  const fixture = await releaseFixture()
  const originalRelease = releaseOf(fixture.root)
  if (originalRelease.kind !== 'trusted') throw new Error('release unavailable')
  const base = originalRelease.manifest.entries.find(entry => entry.asset.name === 'Shell')
  if (base === undefined) throw new Error('fixture Shell missing')
  const toy = {
    ...base,
    asset: { name: 'ToyEcho', adoption: { ...base.asset.adoption, name: 'ToyEcho' } },
  }
  const release = {
    ...originalRelease,
    manifest: { ...originalRelease.manifest, entries: [...originalRelease.manifest.entries, toy] },
  }
  if (release.kind !== 'trusted') throw new Error('release unavailable')
  const tenant = fixtureTenant('a')
  const principal = okOf(
    sessionWorkIssuerOf(fixture.env)({ tenant, session: 'forward-test' }),
    'principal',
  )
  const call = okOf(decodeToolCallId('forward-parent'), 'call')
  const consumer = {
    owner: '@omne-harness/agent',
    work: 'forward-test',
    position: '1',
    purpose: 'action',
  }
  const authorOf = (name: ToolName) => {
    const module =
      name === 'TodoItems'
        ? release.modules.todoItemsToolModule
        : name === 'BkgToolCalls'
          ? release.modules.backgroundCallsToolModule
          : name === 'Web'
            ? release.modules.webToolModule
            : name === 'Ask'
              ? release.modules.askToolModule
              : name === 'Tools'
                ? release.modules.toolsToolModule
                : name === 'Code'
                  ? release.modules.codeToolModule
                  : name === 'Shell' || name === 'ToyEcho'
                    ? release.modules.shellToolModule
                    : release.modules.filesToolModule
    return okOf(
      module.createAuthor(tree(TEST_CONSTRUCTION[name === 'ToyEcho' ? 'Shell' : name])),
      'author',
    )
  }
  const request = (name: ToolName): FixedToolRequest => {
    const entry = release.manifest.entries.find(item => item.asset.name === name)
    if (entry === undefined) throw new Error('no release entry')
    const author = authorOf(name)
    const definition = okOf(
      judgeToolDefinition(deriveDefinition(governanceOf(entry), author.facts)),
      'definition',
    )
    return {
      availability: {
        kind: 'available',
        definition,
        executor: entry.module.executor,
        layer: { kind: 'official' },
      },
      invocation: {
        kind: 'direct',
        source: { owner: 'fixture', record: 'parent', revision: '1', digest: 'fixture' },
      },
      command: 'help',
      label: { intent: null, tool: definition.name, command: 'help', preview: '' },
      arguments: { original: '{}', effective: '{}', complete: true },
      settings: entry.settings,
      context: RELEASE_REQUEST_CONTEXT,
      workspace: null,
      requesterScope: okOf(decodeScopeRef({ ref: 'forward-test-scope' }), 'scope'),
      resources: [],
      scope: runToolScope(tenant, consumer),
      consumer,
      batchDecision: null,
      mode: 'foreground',
      limits: { concurrency: 1, scopeBudget: null, foregroundMs: 234, backgroundAfterMs: null },
    }
  }
  const inspect: ToolCatalog<unknown>['inspect'] = async input =>
    input.name === 'Web' ||
    input.name === 'Files' ||
    input.name === 'Shell' ||
    input.name === 'Tools' ||
    input.name === 'ToyEcho' ||
    input.name === 'Code' ||
    input.name === 'Ask'
      ? { ok: request(input.name).availability }
      : { failure: { kind: 'invalid', field: 'name', reason: 'unknown' } }
  const catalog: ToolCatalog<unknown> = {
    inspect,
    inspectEach: async input => ({
      ok: await Promise.all(input.names.map(name => inspect({ ...input, name, command: null }))),
    }),
    search: async () => ({ ok: { entries: [], next: null } }),
    usage: async () => ({
      failure: { kind: 'unavailable', dependency: 'fixture', diagnostic: 'unused' },
    }),
  }
  /** By the parsers the calls themselves are read with. */
  const registry = {
    peek: (_access, { definition }) =>
      succeed({ implementation: authorOf(definition.name as ToolName) } as never),
  } as Pick<LocalToolBindingRegistry<unknown, unknown, never>, 'peek'>
  const checkArguments = createLocalArgumentsCheck<unknown, unknown, never>(
    () => registry as LocalToolBindingRegistry<unknown, unknown, never>,
  )
  let webResident = true
  let toyResident = false
  const view: LocalToolCatalogViewSource<unknown> = {
    read: async () => ({
      ok: {
        scope: { owner: 'fixture', record: 'forward-test', revision: '1', digest: 'fixture' },
        revision: String(toyResident),
        entries: release.manifest.entries.map(entry => ({
          key: { layer: { kind: 'official' }, asset: entry.asset },
          resident:
            entry.asset.name === 'ToyEcho'
              ? toyResident
              : entry.asset.name === 'Web'
                ? webResident
                : true,
        })),
      },
    }),
  }
  return {
    setWebResident(value: boolean) {
      webResident = value
    },
    view,
    setToyResident: (value: boolean) => {
      toyResident = value
    },
    fixture,
    release,
    tenant,
    principal,
    call,
    request,
    catalog,
    checkArguments,
    parent: { principal, tenant, request: request('Tools') },
    close: () => fixture.root.fiber.dispose(),
  }
}
