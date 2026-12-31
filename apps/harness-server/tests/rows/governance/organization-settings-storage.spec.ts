// @module-tag slow
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createSqliteStorage } from '@omne-harness/sqlite-provider'
import { combinationManifest, manifestDigest } from '@omne-harness/sql-contract'
import { settingsSourceIdentities } from '@omne-harness/settings'
import { createStandaloneSettingsOwner } from '@omne-harness/settings-local'
import {
  createSettingsSourceReservations,
  type SettingsSourceRequest,
} from '@omne-harness/settings-local/preparation'
import { organizationCodec } from '@omne-harness/legal-identity'
import { productionStorageCatalog } from '../../../dist/rows/storage/production-catalog.js'
import { loadProductionRelease } from '../../../src/entry/tool-release.ts'
import { organizationSettingsCombination } from '../../../src/rows/governance/organization-settings-combination.ts'
import { VERSION_DIGEST_LENGTH } from '../../../src/rows/governance/storage-combinations.ts'
import { installToolOrganizationSource } from '../../../src/rows/governance/tool-installation-source.ts'
import { withdrawDroppedTools } from '../../../src/rows/governance/tool-withdrawal.ts'
import { installToolAsset } from '../../../src/rows/governance/tool-installation-assets.ts'
import { providerConfig, TENANT_A, textOf } from '../storage/fixtures/tree.ts'
import { toolAssetsWorld } from './tool-assets-world.ts'

const cleanup: Array<() => unknown | Promise<unknown>> = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

async function world() {
  const release = await loadProductionRelease()
  if (release.kind !== 'trusted') throw new Error('Tool release unavailable')
  const definition = release.manifest.entries.flatMap(
    entry => entry.governance.declaration.settings,
  )[0]
  if (!definition) throw new Error('Release has no settings definition')
  const catalog = await productionStorageCatalog(async () => release)
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'organization-settings-')))
  cleanup.push(() => rmSync(root, { recursive: true, force: true }))
  const made = await createSqliteStorage({
    config: providerConfig(root),
    materials: catalog,
    closeLeases: { admit: () => ({}), release() {} },
  })
  if (made.kind !== 'created') throw new Error(JSON.stringify(made))
  cleanup.push(() => made.control.close({ initiator: 'disposal' }))
  const domain = { scope: { kind: 'system' as const }, transactionDomain: 'system.settings' }
  const { participants, ...registration } = organizationSettingsCombination(catalog)
  expect(
    await made.storage.registerCombination({ ...domain, ...registration, participants }),
  ).toMatchObject({ kind: 'registered' })
  const organization = organizationCodec.encode(TENANT_A.organization)
  if (!organization.ok) throw new Error('Invalid fixture organization')
  const target = {
    kind: 'independent' as const,
    providerId: 'governance',
    definitionId: 'permission-source',
    scopeRef: organization.value,
  }
  const owner = createStandaloneSettingsOwner({ storage: made.storage, domain, ...registration })
  cleanup.push(() => owner.close())
  const sources = createSettingsSourceReservations<string>({
    storage: made.storage,
    domain,
    registration,
    access: {
      async authorize(principalRef, request) {
        return {
          kind: 'authorized',
          principalRef,
          scope: domain.scope,
          target: request.source.target,
        }
      },
    },
    destination: {
      async recognize(request) {
        return { kind: 'known', request }
      },
      async seal(request) {
        return { kind: 'terminal', request, outcome: 'aborted' }
      },
    },
  })
  cleanup.push(() => sources.control.close())
  const request: SettingsSourceRequest = {
    source: { domain, target },
    destination: {
      ownerRef: 'governance',
      identity: {
        domain: {
          scope: { kind: 'tenant', tenant: textOf(TENANT_A) },
          transactionDomain: 'tenant.fixture',
        },
        principalRef: 'source-reader-fixture',
        operation: { operationId: 'source-operation' },
      },
      attemptId: 'source-attempt',
      commandDigest: 'a'.repeat(64),
      route: 'harness.governance.session-write',
    },
  }
  const provision = (operationId: string, expectedRevision: number | null) =>
    owner.mutate({
      kind: 'provision',
      operationId,
      expectedRevision,
      record: {
        publicationRef: null,
        target,
        definition,
        sources: [
          {
            sourceId: 'organization',
            ownerRef: 'settings',
            scope: { kind: 'organization', subjectRef: organization.value },
          },
        ],
        grants: [{ sourceId: 'organization', actions: ['set', 'clear', 'lock', 'unlock'] }],
      },
    })
  /** The owner another release opens over the same store: what takes part in a write is not the same there. */
  const ownerOfNextRelease = async () => {
    const taking = [...participants, 'plugin.store']
    const next = combinationManifest({ catalog, participants: taking })
    if (next.kind !== 'manifest') throw new Error(JSON.stringify(next))
    const later = {
      combinationVersion: 'next-release',
      manifestDigest: manifestDigest(next.manifest),
    }
    expect(
      await made.storage.registerCombination({ ...domain, ...later, participants: taking }),
    ).toMatchObject({ kind: 'registered' })
    const opened = createStandaloneSettingsOwner({ storage: made.storage, domain, ...later })
    cleanup.push(() => opened.close())
    return opened
  }
  return {
    sources,
    request,
    provision,
    owner,
    ownerOfNextRelease,
    definition,
    organizationId: organization.value,
  }
}

it('captures an installed empty organization source and holds it until the original destination settles', async () => {
  const w = await world()
  expect(await w.owner.readTarget(w.request.source.target)).toEqual({ kind: 'not_found' })
  expect(await w.provision('install-source', null)).toMatchObject({
    kind: 'committed',
    revision: 1,
  })
  const held = await w.sources.service.reserve('source-reader-fixture', w.request)
  expect(held).toMatchObject({
    kind: 'held',
    snapshot: { presence: 'absent', state: { revision: 0 } },
  })
  expect(await w.provision('replace-while-held', 1)).toMatchObject({ kind: 'rejected' })
  expect(await w.sources.service.settle(w.request)).toMatchObject({
    kind: 'settled',
    outcome: 'aborted',
  })
  expect(await w.sources.service.reserve('source-reader-fixture', w.request)).toMatchObject({
    kind: 'settled',
    outcome: 'aborted',
  })
  expect(await w.provision('replace-after-settlement', 1)).toMatchObject({
    kind: 'committed',
    revision: 2,
  })
  expect(await w.owner.readTarget(w.request.source.target)).toMatchObject({
    kind: 'found',
    retired: false,
    projection: { target: w.request.source.target, ownerRevision: 2 },
  })
})

it('does not convert an uninstalled organization target into an empty source', async () => {
  const w = await world()
  expect(await w.sources.service.reserve('source-reader-fixture', w.request)).toMatchObject({
    kind: 'rejected',
  })
})

it('installs one shared organization target concurrently without rewriting it or reviving retirement', async () => {
  const w = await world()
  const input = {
    owner: w.owner,
    definition: w.definition,
    organizationId: w.organizationId,
    epoch: 'opening-1',
  }
  const [first, second] = await Promise.all([
    installToolOrganizationSource(input),
    installToolOrganizationSource(input),
  ])
  expect(first).toMatchObject({ kind: 'ready' })
  expect(second).toEqual(first)
  if (first.kind !== 'ready') throw new Error(JSON.stringify(first))
  const before = await w.owner.readTarget(first.source.target)
  expect(before).toMatchObject({
    kind: 'found',
    projection: { ownerRevision: 1, definition: w.definition },
  })
  expect(await installToolOrganizationSource(input)).toEqual(first)
  expect(await w.owner.readTarget(first.source.target)).toEqual(before)
  expect(
    await w.owner.mutate({
      kind: 'retire',
      operationId: 'operator-retire',
      target: first.source.target,
      expectedRevision: 1,
    }),
  ).toMatchObject({ kind: 'committed' })
  expect(await installToolOrganizationSource(input)).toEqual({
    kind: 'inactive',
    source: first.source,
  })
  expect(await w.owner.readTarget(first.source.target)).toMatchObject({
    kind: 'found',
    retired: true,
    projection: { ownerRevision: 2 },
  })
})

it('is ready for the next release over the same store, which writes with other participants', async () => {
  const w = await world()
  const input = { definition: w.definition, organizationId: w.organizationId }
  const opening = (owner: typeof w.owner, epoch: string) =>
    installToolOrganizationSource({ ...input, owner, epoch })
  const installed = await opening(w.owner, 'opening-1')
  expect(installed).toMatchObject({ kind: 'ready' })
  expect(await opening(w.owner, 'opening-2')).toEqual(installed)
  expect(await opening(await w.ownerOfNextRelease(), 'opening-3')).toEqual(installed)
})

it('moves the organization target to the definition the current release declares, keeps revoked grants, and refuses a rebound definition identity', async () => {
  const w = await world()
  const input = {
    owner: w.owner,
    definition: w.definition,
    organizationId: w.organizationId,
    epoch: 'opening-1',
  }
  const installed = await installToolOrganizationSource(input)
  if (installed.kind !== 'ready') throw new Error(JSON.stringify(installed))
  const first = await w.owner.readTarget(installed.source.target)
  if (first.kind !== 'found') throw new Error(JSON.stringify(first))
  const record = {
    publicationRef: null,
    target: installed.source.target,
    definition: w.definition,
    sources: settingsSourceIdentities(first.projection.sources),
    grants: [],
  }
  expect(
    await w.owner.mutate({
      kind: 'provision',
      operationId: 'revoke-grants',
      expectedRevision: 1,
      record,
    }),
  ).toMatchObject({ kind: 'committed' })
  const nextDefinition = { ...w.definition, version: 'installation-test-v2' }
  const read = () => w.owner.readTarget(installed.source.target)
  expect(await installToolOrganizationSource({ ...input, definition: nextDefinition })).toEqual(
    installed,
  )
  expect(await read()).toMatchObject({
    kind: 'found',
    projection: { ownerRevision: 3, grants: [], definition: nextDefinition },
  })
  expect(await installToolOrganizationSource({ ...input, definition: nextDefinition })).toEqual(
    installed,
  )
  expect(await read()).toMatchObject({ projection: { ownerRevision: 3 } })
  expect(await installToolOrganizationSource(input)).toEqual(installed)
  expect(await read()).toMatchObject({
    kind: 'found',
    projection: { ownerRevision: 4, grants: [], definition: w.definition },
  })
  expect(
    await w.owner.mutate({
      kind: 'provision',
      operationId: 'rebind-identity',
      expectedRevision: 4,
      record: { ...record, definition: { ...nextDefinition, providerId: 'another-owner' } },
    }),
  ).toMatchObject({ kind: 'committed' })
  expect(await installToolOrganizationSource({ ...input, definition: nextDefinition })).toEqual({
    kind: 'unavailable',
  })
  expect(await read()).toMatchObject({
    kind: 'found',
    projection: { ownerRevision: 5, definition: { providerId: 'another-owner' } },
  })
})

it('names the combination version after the manifest content, so that changed material registers under a new name', async () => {
  const release = await loadProductionRelease()
  if (release.kind !== 'trusted') throw new Error('Tool release unavailable')
  const catalog = await productionStorageCatalog(async () => release)
  const { manifestDigest, combinationVersion } = organizationSettingsCombination(catalog)
  expect(combinationVersion).toBe(
    `harness-organization-settings/${manifestDigest.slice(0, VERSION_DIGEST_LENGTH)}`,
  )
  expect(combinationVersion).toMatch(/^harness-organization-settings\/[0-9a-f]{16}$/u)
})

it('withdraws the organization source of a tool the release dropped and brings it back, grants kept, when a release brings the tool again (HS-63)', async () => {
  const w = await world()
  const name = /^tool\.(.+)\.permissions$/u.exec(w.definition.definitionId)?.[1]
  if (name === undefined) throw new Error(`not a tool's settings: ${w.definition.definitionId}`)
  const input = {
    owner: w.owner,
    definition: w.definition,
    organizationId: w.organizationId,
    epoch: 'opening-1',
  }
  const installed = await installToolOrganizationSource(input)
  if (installed.kind !== 'ready') throw new Error(JSON.stringify(installed))
  const before = await w.owner.readTarget(installed.source.target)
  const tenant = 'tenant-of-the-test'
  let state = 'held'
  const holding = () => ({
    kind: 'holding',
    holding: { state, revision: state === 'held' ? 1 : 2 },
  })
  const assets = {
    listHeld: async () => ({
      kind: 'page',
      items: [{ name, holdingRef: `harness.preinstalled.tool.${name}` }],
      next: null,
    }),
    readHolding: async () => holding(),
    changeHolding: async () => {
      state = 'withdrawn'
      return { kind: 'committed' }
    },
  }
  expect(
    await withdrawDroppedTools({
      assets: assets as unknown as Parameters<typeof withdrawDroppedTools>[0]['assets'],
      organizationTargets: w.owner,
      tenantRef: tenant,
      organizationId: w.organizationId,
      current: new Set(),
    }),
  ).toBe(true)
  expect(await w.owner.readTarget(installed.source.target)).toMatchObject({
    kind: 'found',
    retired: false,
    withdrawn: true,
    projection: { ownerRevision: 2 },
  })
  expect(await installToolOrganizationSource(input)).toEqual(installed)
  const after = await w.owner.readTarget(installed.source.target)
  expect(after).toMatchObject({ kind: 'found', withdrawn: false, projection: { ownerRevision: 3 } })
  if (after.kind !== 'found' || before.kind !== 'found') throw new Error('no target')
  expect(after.projection.grants).toEqual(before.projection.grants)
})

it('a source that cannot be withdrawn at one opening is withdrawn at the next, and the holding with it (HS-63)', async () => {
  const w = await world()
  const a = await toolAssetsWorld()
  cleanup.push(() => a.close())
  const held = await installToolAsset({
    owner: a.owner,
    tenantRef: a.domain.scope.tenant,
    entry: a.entry,
  })
  if (held.kind !== 'ready') throw new Error(JSON.stringify(held))
  const [definition] = a.entry.governance.declaration.settings
  if (definition === undefined) throw new Error('Shell has no settings definition')
  const installed = await installToolOrganizationSource({
    owner: w.owner,
    definition,
    organizationId: w.organizationId,
    epoch: 'opening-1',
  })
  if (installed.kind !== 'ready') throw new Error(JSON.stringify(installed))
  let refuse = true
  const organizationTargets: typeof w.owner = {
    ...w.owner,
    readTarget: async target => {
      if (!refuse) return w.owner.readTarget(target)
      refuse = false
      return { kind: 'rejected', reason: 'unavailable' }
    },
  }
  const opening = () =>
    withdrawDroppedTools({
      assets: a.owner,
      organizationTargets,
      tenantRef: a.domain.scope.tenant,
      organizationId: w.organizationId,
      current: new Set(),
    })
  expect(await opening()).toBe(false)
  expect(await opening()).toBe(true)
  expect(await w.owner.readTarget(installed.source.target)).toMatchObject({
    kind: 'found',
    withdrawn: true,
  })
  expect(
    await a.owner.readHolding({
      holdingRef: held.target.holdingRef,
      scopeRef: held.target.scopeRef,
    }),
  ).toMatchObject({
    holding: { state: 'withdrawn' },
  })
})
