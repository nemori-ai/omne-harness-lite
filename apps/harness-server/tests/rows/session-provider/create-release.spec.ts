import { assetCategoriesRow } from '../../../src/rows/asset-categories/index.ts'
import { definitionsRow } from '../adoptions/support.ts'
import { brought, officialLayer, readingOf } from '../adoptions/definitions.ts'
import { releasedAdoptions, releasedDefinitions } from '../adoptions/released.ts'
import { readPublishedView } from '../../../src/rows/session-ad03/published-view.ts'
import '../../../src/rows/session-ad03/modes.ts'
import { contextInitialization } from '../../../src/assembly/session-context-initialization.ts'
import { sessionAd03Row } from '../../../src/rows/session-ad03/index.ts'
import { sessionModesPrincipals } from '../../../src/entry/session-modes-principals.ts'
import { sessionModesIssuerOf, sessionWorkIssuerOf } from '../../../src/entry/principals.ts'
import { scopedRuntimeContextTrust } from '../../../src/entry/execution-wiring.ts'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { contextScopeOf } from '@omne-harness/session-contract'
import { sessionInquiryBinding } from '@omne-harness/session-adapters/cordis'
// @module-tag slow
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { mappedDefinitionFor } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import type {
  SessionCommand,
  SessionCreation,
  SessionIdentityBridge,
} from '@omne-harness/session-contract'
import {
  createScriptedSessionIdentityBridge,
  operationId,
  ordinaryInput,
  sessionId,
} from '@omne-harness/session-contract/testing'
import {
  SessionIdentityBridgeService,
  sessionIdentityKey,
  sessionKey,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'
import { toolGenerationsKey, type ToolGenerations } from '@omne-harness/tool-cordis-contract/cordis'
import { runtimeContextTrust } from '../../../src/entry/runtime-context-trust.ts'
import {
  TOOL_RELEASE_REGISTRANT_KEY,
  toolContributionAuthority,
  toolReleaseRegistrant,
  type ToolReleaseRegistrant,
} from '../../../src/entry/tool-release.ts'
import { storageSync } from '../../../src/entry/storage-host.ts'
import { toolResidencyPrincipal } from '../../../src/entry/tool-residency-principal.ts'
import { localOperatorLayer } from '../../../src/local/operator-defaults.ts'
import { sessionClock } from '../../../src/entry/session-clock.ts'
import type { RowSpec } from '../../../src/loader.ts'
import { defineRow } from '../../../src/row.ts'
import { adoptionSourcesRow } from '../../../src/rows/adoption-sources/index.ts'
import { agentAdoptionsRow } from '../../../src/rows/agent-adoptions/index.ts'
import { runtimeContextRow } from '../../../src/rows/runtime-context/index.ts'
import { sessionAd10Row } from '../../../src/rows/session-ad10/index.ts'
import { sessionAd12Row } from '../../../src/rows/session-ad12/index.ts'
import { sessionProviderRealRow } from '../../../src/rows/session-provider/real.ts'
import { storageRow } from '../../../src/rows/storage/index.ts'
import { toolBindingsRow } from '../../../src/rows/tool-bindings/index.ts'
import { dynamisRow } from '../../../src/rows/dynamis/index.ts'
import { awayTools, standOfficialTool } from '../../../src/entry/official-tools.ts'
import { toolHostRow } from '../../../src/rows/tool-host/index.ts'
import { toolResidencyRow } from '../../../src/rows/tool-residency/index.ts'
import { TEST_CONSTRUCTION, authorityOf, formalManifest } from '../tool-host/support.ts'
import {
  BASE_ENTRY_OBJECTS,
  declared,
  loadTree,
  makeBase,
  storageRows,
  type Base,
  type LoadedTree,
} from '../session-fixtures/tree.ts'
import { disabledTelemetryRow } from '../telemetry/support.ts'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { heldPoint } from '@omne-harness/assets'
import { categoryContributionPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { toolBodyContract } from '@omne-harness/tool-contract'
import { tenantAssetsStandIn } from '../../support/tenant-assets-stand-in.ts'
import { TENANT_A } from '../storage/fixtures/tree.ts'

type CreateCommand = Extract<SessionCommand, { kind: 'create' }>
type Distribution = Readonly<{ rows: readonly Readonly<{ id: string; config: unknown }>[] }>
const releaseDistribution = JSON.parse(
  readFileSync(new URL('../../../config/serve.distribution.json', import.meta.url), 'utf8'),
) as Distribution

const released = await releasedDefinitions()
/** The definitions of this tree: the ones of the release, and one that keeps nothing resident. */
const PLAIN = officialLayer([brought('plain')])
const releaseReading = readingOf([], {
  config: releasedAdoptions,
  official: () => [...released, ...PLAIN],
})

/** The tools the release definition of coding keeps resident, in its order: the release is the list, the spec keeps none. */
const residentNames = await (async () => {
  const read = await releaseReading.named({ tenant: TENANT_A }, 'coding')
  if (read.kind !== 'found') throw new Error(JSON.stringify(read))
  return (read.entry.residentReferences ?? [])
    .filter(reference => reference.category === 'tool')
    .map(reference => reference.name)
})()

/** The category of the tools, which a definition that inherits them reads; the tools themselves come with the Tool rows. */
const toolCategoryRow = defineRow({
  row: 'test-tool-category',
  implementation: 'real',
  manifest: { provides: [], injects: [assetCategoriesKey], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: categoryContributionPlugin(
    'test-tool-category',
    { contract: toolBodyContract(), display: { title: 'tool', summary: 'Tools.' } },
    heldPoint({ name: 'test.tools', key: 'the name of the tool', summary: 'Tools.' }),
  ),
})

function identityDouble(): RowSpec {
  return declared(
    defineRow({
      row: 'session-ad09',
      implementation: 'contract-double',
      manifest: { provides: [sessionIdentityKey], injects: [], sameProviderGroup: null },
      lifecycle: { kind: 'none' },
      plugin: {
        name: 'session-ad09-double',
        apply(ctx: Context) {
          const scripted = createScriptedSessionIdentityBridge<unknown>('allow')
          class Identity extends SessionIdentityBridgeService<unknown> {
            readonly prepare: SessionIdentityBridge<unknown>['prepare'] = (input, command) =>
              scripted.prepare(input, command)
          }
          new Identity(ctx)
        },
      },
    }),
  )
}

const live: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const release of live.splice(0).reverse()) await release()
})

async function start(
  base: Base,
  tools: 'none' | 'release' = 'none',
  modes = false,
): Promise<
  LoadedTree & {
    modePrincipal: unknown
    modeReader: unknown
    storageProbe: () => Context['storage'] | undefined
    modesProbe: () => Context['sessionModesInstallation'] | undefined
  }
> {
  let modesProbe: () => Context['sessionModesInstallation'] | undefined = () => undefined
  let modePrincipal: unknown
  let modeReader: unknown
  let storageProbe: () => Context['storage'] | undefined = () => undefined
  const release = tools === 'release'
  const local = localOperatorLayer({
    distribution: releaseDistribution,
    locations: {
      storageRoot: base.storageRoot,
      vaultFile: `${base.stateRoot}/vault`,
      hostFilesDir: base.stateRoot,
      assetsRoot: `${base.stateRoot}/assets`,
      historyIndexRoot: `${base.stateRoot}/history-index`,
      historyMeaningModels: `${base.stateRoot}/history-meaning-models`,
      mediaRoot: `${base.stateRoot}/media`,
      pluginFloorDir: `${base.stateRoot}/plugin-floor`,
    },
    settings: {
      version: 1,
      port: 8965,
      workspace: base.stateRoot,
      shell: '/bin/bash',
      shellEnvironment: {},
    },
    platform: 'linux',
    shutdownDeadlineMs: 10_000,
  })
  const storage = local.ops.find(operation => operation.id === 'storage')
  if (storage === undefined) throw new Error('the local operator has no storage configuration')
  const tree = await loadTree({
    base,
    rows: [
      disabledTelemetryRow(),
      ...storageRows(base).specs.map(spec =>
        spec.row.id === 'storage' ? declared(storageRow, storage.config) : spec,
      ),
      identityDouble(),
      declared(tenantAssetsStandIn),
      declared(dynamisRow),
      declared(assetCategoriesRow),
      declared(definitionsRow([...released, ...PLAIN])),
      declared(toolCategoryRow),
      declared(agentAdoptionsRow, releasedAdoptions),
      declared(adoptionSourcesRow),
      declared(sessionAd10Row),
      declared(runtimeContextRow),
      declared(sessionAd12Row),
      ...(modes
        ? [
            declared(sessionAd03Row, {
              scopeIndexEntries: 100,
              pageBytes: 1048576,
              defaultDirectory: base.stateRoot,
              thread: { recentSessions: 8, backgroundCalls: 10, charactersOfEach: 80 },
            }),
          ]
        : []),
      declared(sessionProviderRealRow, { admission: 'none' }),
      ...(release
        ? [
            declared(toolBindingsRow),
            declared(toolHostRow, { construction: TEST_CONSTRUCTION }),
            declared(toolResidencyRow, { pageSize: 100 }),
          ]
        : []),
    ],
    entryObjects: [
      ...BASE_ENTRY_OBJECTS,
      sessionClock,
      modes ? scopedRuntimeContextTrust : runtimeContextTrust,
      ...(modes
        ? [
            sessionModesPrincipals,
            {
              name: 'mode-test-access',
              implementation: 'contract-double' as const,
              install(_scope: Context, env: import('../../../src/types.ts').EntryEnv) {
                storageProbe = () => env.readTrusted('storage').get('storage')
                modesProbe = () =>
                  env.readTrusted('sessionModesInstallation').get('sessionModesInstallation')
                modePrincipal = sessionModesIssuerOf(env)(TENANT_A)
                const issued = sessionWorkIssuerOf(env)({
                  tenant: TENANT_A,
                  session: 'session-modes-live',
                })
                if ('failure' in issued) throw new Error('mode reader fixture failed')
                modeReader = issued.ok
              },
            },
          ]
        : []),
      ...(release
        ? [storageSync, toolResidencyPrincipal, toolReleaseRegistrant, toolContributionAuthority]
        : []),
    ],
  })
  live.push(() => tree.dispose())
  return { ...tree, modePrincipal, modeReader, storageProbe, modesProbe }
}

function faces(tree: LoadedTree, caller: 'intake' | 'coordinator'): SessionService<unknown> {
  const session: SessionService<unknown> | undefined = tree.root.intercept(sessionKey, {
    caller,
  }).session
  if (session === undefined) throw new Error('the tree provides no session')
  return session
}

async function releaseCreation(
  name: string,
  patch: Partial<SessionCreation> = {},
): Promise<SessionCreation> {
  const resolved = await mappedDefinitionFor(releaseReading, { tenant: TENANT_A }, name)
  if (resolved === undefined || resolved === 'unavailable')
    throw new Error(`${name} is not a definition of the release`)
  return {
    definition: { name, candidate: resolved.candidate },
    execution: resolved.execution,
    purpose: 'r2-d7 first create',
    workspace: null,
    workspaceAttachment: null,
    modes: { kind: 'tenant-default', source: resolved.tenantDefaults },
    initial: null,
    entryContract: resolved.entryContract,
    ...(resolved.initialModelSelection === undefined
      ? {}
      : { initialModelSelection: resolved.initialModelSelection }),
    ...patch,
  }
}

async function loadReleaseAuthors(tree: LoadedTree): Promise<void> {
  const generations = tree.service<ToolGenerations<unknown, unknown, never>>(toolGenerationsKey)
  const registrant = tree.root.get(TOOL_RELEASE_REGISTRANT_KEY) as ToolReleaseRegistrant | undefined
  if (generations === undefined || registrant === undefined)
    throw new Error('the tree has no tool generations or no release registrant')
  const manifest = formalManifest()
  // The official Plugins are not in this tree: their tools stand as each of them would put its own.
  for (const name of awayTools(tree.root))
    standOfficialTool(tree.root, name, (_ctx, _call, own) => own as never)
  for (const name of residentNames) {
    const loaded = await generations.ensureLoaded({
      authority: authorityOf(manifest, name),
      access: registrant,
    })
    if (!('ok' in loaded)) throw new Error(`${name} did not load: ${JSON.stringify(loaded)}`)
  }
}

const SESSION = sessionId('release-first')
const access = { principal: 'tester', tenant: TENANT_A, session: SESSION }

function create(tree: LoadedTree, creation: SessionCreation, name = 'release-first') {
  const command: CreateCommand['input'] = {
    tenant: TENANT_A,
    session: sessionId(name),
    operation: operationId(`create-${name}`),
    creation,
  }
  return faces(tree, 'intake').management.create({ principal: 'tester', ...command })
}

describe('the first create of a tenant over the release rows of the Session path', () => {
  it(
    'every row is ACTIVE: the real evidence bridge is on the real adoption source and the two entry sources',
    { timeout: 60_000 },
    async () => {
      const base = makeBase()
      live.push(() => base.release())
      const tree = await start(base)
      expect(tree.allActive).toBe(true)
      for (const id of ['adoption-sources', 'session-ad10', 'session-ad12', 'session-provider'])
        expect(tree.state(id)).toMatchObject({ state: 'ACTIVE', missing: [] })
    },
  )

  it(
    '`create` of the release definition answers a receipt and a dormant session; a tree started again over the same storage reads it back',
    { timeout: 90_000 },
    async () => {
      const base = makeBase()
      live.push(() => base.release())
      const first = await start(base)
      const created = await create(first, await releaseCreation('plain'))
      expect(created).toEqual({ ok: expect.anything() })
      if (!('ok' in created)) throw new Error('unreachable')
      expect(created.ok.receipt.operation).toBe(operationId('create-release-first'))
      await first.shutdown()

      const second = await start(base)
      expect(second.allActive).toBe(true)
      const read = await faces(second, 'coordinator').work.readWork(access)
      expect(read).toEqual({ ok: expect.anything() })
      if (!('ok' in read)) throw new Error('unreachable')
      expect(read.ok).toMatchObject({ session: SESSION, tenant: TENANT_A, lifecycle: 'dormant' })
    },
  )

  it(
    '`create` of the coding definition saves the release model selection and reads back',
    { timeout: 90_000 },
    async () => {
      const base = makeBase()
      live.push(() => base.release())
      const tree = await start(base, 'release')
      await loadReleaseAuthors(tree)
      const creation = await releaseCreation('coding')
      expect(creation.initialModelSelection?.name).toBe('anthropic/claude-sonnet-5.6')
      const created = await create(tree, creation, 'coding-first')
      expect(created).toEqual({ ok: expect.anything() })
      const codingAccess = { ...access, session: sessionId('coding-first') }
      const read = await faces(tree, 'coordinator').work.readWork(codingAccess)
      expect(read).toMatchObject({
        ok: { session: sessionId('coding-first'), lifecycle: 'dormant', tenant: TENANT_A },
      })
      const selection = await faces(tree, 'intake').work.readModelSelection(codingAccess)
      expect(selection).toMatchObject({
        ok: { selection: { name: 'anthropic/claude-sonnet-5.6' } },
      })
    },
  )

  it(
    '`create` of coding commits all its residents; J06 projects their release asset adoptions',
    { timeout: 90_000 },
    async () => {
      const base = makeBase()
      live.push(() => base.release())
      const tree = await start(base, 'release')
      expect(tree.allActive).toBe(true)
      await loadReleaseAuthors(tree)
      const created = await create(tree, await releaseCreation('coding'), 'coding-residents')
      expect(created).toEqual({ ok: expect.anything() })
      const read = await faces(tree, 'coordinator').work.readWork({
        ...access,
        session: sessionId('coding-residents'),
      })
      if (!('ok' in read)) throw new Error(`readWork: ${JSON.stringify(read)}`)
      const manifest = formalManifest()
      const adoptionOf = (name: string) => {
        const entry = manifest.entries.find(item => item.asset.name === name)
        if (entry === undefined) throw new Error(`no release entry ${name}`)
        return entry.asset.adoption
      }
      expect(read.ok.residents.map(resident => resident.capability)).toEqual(residentNames)
      const bindings = read.ok.residents.map(resident => ({
        owner: resident.admitted.owner,
        name: resident.capability,
        revision: resident.version,
        digest: resident.admitted.digest,
      }))
      expect(bindings).toEqual(residentNames.map(adoptionOf))
    },
  )

  it(
    '`create` of coding without the Tool rows fails closed with a diagnostic and creates nothing; one that names no resident and still creates',
    { timeout: 90_000 },
    async () => {
      const base = makeBase()
      live.push(() => base.release())
      const tree = await start(base)
      const refused = await create(tree, await releaseCreation('coding'), 'coding-no-tools')
      expect(refused).toMatchObject({
        failure: {
          kind: 'unavailable',
          diagnostic: 'resident tools: tool release: no release contribution authority',
        },
      })
      const read = await faces(tree, 'coordinator').work.readWork({
        ...access,
        session: sessionId('coding-no-tools'),
      })
      expect('ok' in read).toBe(false)
      const plain = await create(tree, await releaseCreation('plain'), 'plain-no-tools')
      expect(plain).toEqual({ ok: expect.anything() })
    },
  )

  it(
    'a creation the mapping does not hold is invalid from the adoption source and creates nothing',
    { timeout: 60_000 },
    async () => {
      const base = makeBase()
      live.push(() => base.release())
      const tree = await start(base)
      const plain = await releaseCreation('plain')
      const unknownName = await create(
        tree,
        { ...plain, definition: { ...plain.definition, name: 'nobody' } },
        'unknown-name',
      )
      expect(unknownName).toMatchObject({ failure: { kind: 'invalid', field: 'definition' } })
      const otherCandidate = await create(
        tree,
        {
          ...plain,
          definition: {
            ...plain.definition,
            candidate: { ...plain.definition.candidate, revision: '2' },
          },
        },
        'other-candidate',
      )
      expect(otherCandidate).toMatchObject({
        failure: { kind: 'invalid', field: 'definition.candidate' },
      })
      const read = await faces(tree, 'coordinator').work.readWork({
        ...access,
        session: sessionId('unknown-name'),
      })
      expect('ok' in read).toBe(false)
    },
  )
})

it(
  'persists initial modes, publishes through the real scope owner, and recalls after reopening SQLite',
  { timeout: 90000 },
  async () => {
    const base = makeBase()
    live.push(() => base.release())
    const first = await start(base, 'none', true)
    const makeInput = async (principal: unknown) => {
      const input = {
        principal,
        tenant: TENANT_A,
        session: sessionId('session-modes-live'),
        operation: operationId('create-session-modes-live'),
        creation: await releaseCreation('plain'),
      }
      return {
        ...input,
        creation: {
          ...input.creation,
          initialization: contextInitialization(input).initialization,
        },
      }
    }
    const input = await makeInput(first.modePrincipal)
    const storage = first.storageProbe()
    if (storage === undefined) throw new Error('no storage')
    const commits = vi.spyOn(storage, 'commit')
    const created = await faces(first, 'intake').management.create(input)
    const depthOf = (value: unknown): number =>
      value !== null && typeof value === 'object'
        ? 1 + Math.max(0, ...Object.values(value).map(depthOf))
        : 0
    const storageRow = releaseDistribution.rows.find(row => row.id === 'storage')
    if (storageRow === undefined) throw new Error('Release storage row absent')
    const releaseLimit = (storageRow.config as { maxJsonDepth: number }).maxJsonDepth
    for (const [request] of commits.mock.calls)
      for (const command of request.commands)
        expect(depthOf(command.facts)).toBeLessThan(releaseLimit)
    if ('failure' in created) throw new Error(JSON.stringify(created.failure))
    expect(created).toHaveProperty('ok')
    const scope = decodeScopeRef({ ref: contextScopeOf({ ...input, generation: '1' }) })
    if ('failure' in scope) throw new Error('bad scope')
    const liveScope = scope.ok
    async function read(tree: Awaited<ReturnType<typeof start>>) {
      const modes = tree.modesProbe()
      if (modes === undefined) throw new Error('mode installation unavailable')
      expect(
        await modes.recoverSession({
          tenant: input.tenant,
          session: input.session,
          scope: liveScope,
        }),
      ).toEqual({ kind: 'ready' })
      const issued = await tree.root.runtimeContextReaderEligibility.current({
        tenant: TENANT_A,
        scope: liveScope,
        principal: tree.modeReader,
        consumer: 'coordinator',
      })
      if (issued.kind !== 'current') throw new Error(JSON.stringify(issued))
      expect(issued).toHaveProperty('kind', 'current')
      const binding = await tree.root
        .intercept('runtimeContext', { consumer: 'coordinator' })
        .runtimeContext.bind(issued.eligibility)
      if (binding.kind !== 'bound') throw new Error(JSON.stringify(binding))
      expect(binding).toHaveProperty('kind', 'bound')
      return binding.reader.read([
        { need: sessionInquiryBinding.need.name, key: sessionInquiryBinding.key },
      ])
    }
    const published = {
      kind: 'success',
      value: [
        {
          value: {
            inquiry: { policy: { onAsk: 'skip-ask' } },
            basis: { session: input.session, permissionRevision: '0' },
          },
        },
      ],
    }
    async function readForPermission(tree: Awaited<ReturnType<typeof start>>) {
      const modes = tree.modesProbe()
      if (modes === undefined) throw new Error('mode installation unavailable')
      const view = await readPublishedView(
        {
          work: faces(tree, 'coordinator').work,
          eligibility: tree.root.runtimeContextReaderEligibility,
          runtime: tree.root.intercept('runtimeContext', { consumer: 'coordinator' })
            .runtimeContext,
          recoverSession: input => modes.recoverSession(input),
        },
        { principal: tree.modeReader, tenant: input.tenant, session: input.session },
        sessionInquiryBinding,
      )
      return 'ok' in view ? view.ok : null
    }
    const expectedInquiry = {
      inquiry: { policy: { onAsk: 'skip-ask' } },
      basis: { session: input.session, permissionRevision: '0' },
    }
    expect(await readForPermission(first)).toMatchObject(expectedInquiry)
    expect(await read(first)).toMatchObject(published)
    const repeated = await faces(first, 'intake').management.create(input)
    const recovered = { ok: { ...created.ok, receipt: { ...created.ok.receipt, recovered: true } } }
    expect(repeated).toEqual(recovered)
    await first.dispose()
    const second = await start(base, 'none', true)
    const restored = await faces(second, 'intake').management.create(
      await makeInput(second.modePrincipal),
    )
    expect(restored).toEqual(recovered)
    expect(await readForPermission(second)).toMatchObject(expectedInquiry)
    expect(await read(second)).toMatchObject(published)
  },
)

it(
  'answers a creation asked again as the one it was, first message included',
  { timeout: 90000 },
  async () => {
    const base = makeBase()
    live.push(() => base.release())
    const tree = await start(base, 'none', true)
    const input = {
      principal: tree.modePrincipal,
      tenant: TENANT_A,
      session: sessionId('session-handed'),
      operation: operationId('create-session-handed'),
      creation: await releaseCreation('plain', {
        initial: ordinaryInput('in-handed', 'What was asked before. '.repeat(20_000)),
      }),
    }
    const { initialization } = contextInitialization(input)
    const asked = { ...input, creation: { ...input.creation, initialization } }
    const { management } = faces(tree, 'intake')
    const created = await management.create(asked)
    if ('failure' in created) throw new Error(JSON.stringify(created.failure))
    expect(await management.create(asked)).toMatchObject({
      ok: { receipt: { revision: created.ok.receipt.revision, recovered: true } },
    })
  },
)
