import { ownerSources } from './sources.ts'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { localDurableFiles } from '@omne-harness/sqlite-provider'
import canonicalize from 'canonicalize'
import {
  capabilityId,
  contractsFor,
  createCategoryPoint,
  createHeldBook,
  heldLayerSource,
  pinBody,
  readBodyText,
  type CategoryContracts,
  type CategoryContribution,
  type CategoryPoint,
} from '@omne-harness/assets'
import { SettingDefinitionsSchema } from '@omne-harness/settings'
import { settingsSqlMaterials, type SettingsProjectionBinding } from '@omne-harness/settings-local'
import { SETTINGS_RECOVERY_PARTICIPANTS } from '@omne-harness/settings-local/preparation'
import {
  combinationManifest,
  manifestDigest,
  type SqlMaterialCatalog,
  type SqlStorage,
} from '@omne-harness/sql-contract'
import { createSqliteStorage } from '@omne-harness/sqlite-provider'
import {
  assetsSettingsProjectionCommand,
  type CaptureScope,
  assetsSqlMaterials,
  createAssetsLocal,
  tenantListing,
} from '../src/index.ts'
import { config } from './config.ts'

export function definition(version = '1', enabled = false) {
  return SettingDefinitionsSchema.parse({
    providerId: 'service',
    definitionId: 'preferences',
    version,
    groups: [
      {
        id: 'general',
        parentId: null,
        title: 'General',
        description: 'Common preferences',
        order: 0,
      },
    ],
    items: [
      {
        id: 'enabled',
        groupId: 'general',
        category: 'preference',
        presentation: {
          title: 'Show tips',
          description: 'Show help during use',
          impact: 'Used on next read',
          clear: 'Use the outer value',
          adoption: 'next-read',
        },
        valueSchema: { type: 'boolean' },
        default: { kind: 'value', value: enabled },
        merge: 'override',
        sensitivity: 'ordinary',
      },
    ],
  })
}
export const service: CategoryContribution = {
  display: { title: 'Service', summary: 'A category that exists only in these tests.' },
  contract: {
    category: 'service',
    schema: { kind: 'null' },
    judge: () => ({ ok: true }),
    deriveDeclarations: () => ({ entries: [] }),
    references: () => [],
    settings(body, context) {
      const enabled =
        body.kind === 'object' &&
        body.entries.some(
          entry => entry.key === 'enabled' && entry.value.kind === 'boolean' && entry.value.value,
        )
      return definition(context?.definition, enabled)
    },
  },
  point: 'service.items',
}
/** The categories a test gives, as the tenant of the test sees them; an in-memory point shows every asker the same. */
const contractsOf = (given: CategoryContracts | CategoryPoint): CategoryContracts =>
  'contribute' in given ? contractsFor(given, null) : given

export const categories = createCategoryPoint()
categories.contribute(service)
export function pinned(version = '1', enabled = false, name = 'example') {
  const id = capabilityId('service', name)
  const body = readBodyText(JSON.stringify({ enabled }), {
    maxBytes: 1000,
    maxDepth: 8,
    maxItems: 100,
    maxMembers: 100,
    maxStringLength: 100,
    maxNumberLength: 100,
  })
  if (!id.ok || body.kind !== 'ok') throw new Error('invalid fixture')
  return pinBody({ identity: id.id, version, source: 'owner-source', body: body.value })
}
export function noteBody(name: string) {
  const id = capabilityId('note', name)
  const body = readBodyText('null', {
    maxBytes: 100,
    maxDepth: 2,
    maxItems: 1,
    maxMembers: 1,
    maxStringLength: 10,
    maxNumberLength: 10,
  })
  if (!id.ok || body.kind !== 'ok') throw new Error('invalid fixture')
  return pinBody({ identity: id.id, version: '1', source: 'owner-source', body: body.value })
}
export function definitionRef(version = '1', enabled = false) {
  return {
    providerId: 'service',
    definitionId: 'preferences',
    version,
    digest: createHash('sha256')
      .update(canonicalize(definition(version, enabled)) ?? '')
      .digest('hex'),
  }
}
export const target = { kind: 'asset' as const, holdingRef: 'holding-a', scopeRef: 'tenant-a' }
export const grants = [
  {
    sourceId: 'tenant',
    actions: ['set', 'clear', 'lock', 'unlock'] as ('set' | 'clear' | 'lock' | 'unlock')[],
  },
]
export async function openWorld(
  options: {
    categories?: CategoryContracts | CategoryPoint
    config?: Partial<import('@omne-harness/sqlite-provider').SqliteStorageConfig>
    root?: string
    ownerWrap?: (storage: SqlStorage) => SqlStorage
    packageRoot?: string
    afterPackageStep?: Parameters<typeof createAssetsLocal>[0]['afterPackageStep']
    packageDurability?: Parameters<typeof createAssetsLocal>[0]['packageDurability']
    uploads?: Parameters<typeof createAssetsLocal>[0]['uploads']
    clock?: () => number
    onCommitted?: Parameters<typeof createAssetsLocal>[0]['onCommitted']
    held?: Parameters<typeof createAssetsLocal>[0]['held']
    /** Keeps what the store holds in a book, so `tenantLayer` has candidates. */
    withBook?: boolean
  } = {},
) {
  const parent = fileURLToPath(
    new URL('../../../../tmp/closures/assets-local/databases/', import.meta.url),
  )
  mkdirSync(parent, { recursive: true })
  const root = options.root ?? mkdtempSync(join(parent, 'case-'))
  const assets = assetsSqlMaterials(),
    settings = settingsSqlMaterials()
  const materials: SqlMaterialCatalog = {
    catalogProtocol: 'sql-catalog/1',
    participants: [...assets.participants, ...settings.participants],
    migrations: [...assets.migrations, ...settings.migrations],
    readHandlers: [...assets.readHandlers, ...settings.readHandlers],
    declaredCombinations: { tenant: null, system: null },
  }
  const domain = {
    scope: { kind: 'tenant', tenant: 'tenant-a' } as const,
    transactionDomain: 'assets.test',
  }
  const participants = [
    ...assets.participants.map(p => p.participant),
    ...SETTINGS_RECOVERY_PARTICIPANTS,
  ]
  const manifest = combinationManifest({ catalog: materials, participants })
  if (manifest.kind !== 'manifest') throw new Error(JSON.stringify(manifest))
  const combination = {
    ...domain,
    combinationVersion: 'assets-test/1',
    manifestDigest: manifestDigest(manifest.manifest),
    participants,
  }
  const result = await createSqliteStorage({
    config: { ...config(root), ...options.config },
    materials,
    closeLeases: { admit: () => ({}), release: () => {} },
  })
  if (result.kind !== 'created') throw new Error(JSON.stringify(result))
  const storage = result.storage
  const registered = await storage.registerCombination(combination)
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  const book = createHeldBook('tenant-a')
  const ownerOptions: Parameters<typeof createAssetsLocal>[0] = {
    ...combination,
    domain,
    storage: options.ownerWrap?.(storage) ?? storage,
    categories: contractsOf(options.categories ?? categories),
    ...(options.packageRoot === undefined ? {} : { packageRoot: options.packageRoot }),
    ...(options.afterPackageStep === undefined
      ? {}
      : { afterPackageStep: options.afterPackageStep }),
    packageDurability: options.packageDurability ?? localDurableFiles,
    ...(options.uploads === undefined ? {} : { uploads: options.uploads }),
    ...(options.clock === undefined ? {} : { clock: options.clock }),
    ...(options.onCommitted === undefined ? {} : { onCommitted: options.onCommitted }),
    ...(options.held !== undefined
      ? { held: options.held }
      : options.withBook === true
        ? { held: book }
        : {}),
  }
  const owner = createAssetsLocal(ownerOptions)
  const peers: ReturnType<typeof createAssetsLocal>[] = []
  /** Another process over the same store and the same package root: a staging area of its own. */
  function peer(afterPackageStep?: Parameters<typeof createAssetsLocal>[0]['afterPackageStep']) {
    const { afterPackageStep: _own, ...shared } = ownerOptions
    const made = createAssetsLocal({
      ...shared,
      ...(afterPackageStep === undefined ? {} : { afterPackageStep }),
      stagingArea: `peer-${peers.length + 1}`,
    })
    peers.push(made)
    return made
  }
  if (options.withBook === true) await owner.syncHeld()
  const tenantLayer = heldLayerSource({
    layer: 'tenant',
    tenant: 'tenant-a',
    read: book.read,
    list: tenantListing(owner),
  })
  async function setup() {
    const published = await owner.publish({
      operationId: 'publish-1',
      assetRef: 'asset-a',
      pinned: pinned(),
      expectedRevision: 0,
    })
    const held = await owner.hold({
      operationId: 'hold-1',
      holdingRef: target.holdingRef,
      scopeRef: target.scopeRef,
      assetRef: 'asset-a',
      selection: { kind: 'follow' },
      sources: ownerSources('tenant'),
      grants,
    })
    if (published.kind !== 'committed' || held.kind !== 'committed')
      throw new Error(JSON.stringify({ published, held }))
  }
  async function capture(
    overrides: Partial<SettingsProjectionBinding['request']> = {},
    scope: CaptureScope = { excluded: [] },
  ) {
    const binding: SettingsProjectionBinding = {
      domain,
      principalRef: 'alice',
      captureId: randomUUID(),
      request: {
        deploymentRef: 'deployment',
        mode: 'management',
        targets: [],
        selectionRef: null,
        ...overrides,
      },
    }
    return storage.commit({
      identity: {
        ...domain,
        operation: 'assets.capture',
        protocolVersion: '2',
        operationKey: binding.captureId,
      },
      combinationVersion: combination.combinationVersion,
      manifestDigest: combination.manifestDigest,
      commands: [assetsSettingsProjectionCommand(binding, scope)],
    })
  }
  let closing: Promise<void> | undefined
  return {
    root,
    domain,
    storage,
    owner,
    peer,
    tenantLayer,
    combination,
    setup,
    capture,
    close() {
      return (closing ??= (async () => {
        await owner.close()
        for (const made of peers) await made.close()
        const closed = await result.control.close({ initiator: 'disposal' })
        if (closed.kind !== 'closed') throw new Error(JSON.stringify(closed))
      })())
    },
  }
}
export type World = Awaited<ReturnType<typeof openWorld>>
