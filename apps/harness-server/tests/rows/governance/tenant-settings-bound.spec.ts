// @module-tag slow
import { rmSync } from 'node:fs'
import { afterEach, expect, it } from 'vitest'
import type { ManagedAsset } from '@omne-harness/assets'
import { organizationCodec, tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  createTenantSettings,
  type SettingDefinitions,
  type SettingsTarget,
  type SettingsTargetView,
  type TenantSettingsWriteResult,
} from '@omne-harness/settings'
import { canonicalDigest } from '@omne-harness/tool'
import { openSourceServiceWorld } from '../../../../../packages/assets/settings-local/tests/source-service-world.ts'
import {
  gatedSettings,
  storedCategoryGateRelease,
  type CategoryGateTemplate,
} from '../../../src/entry/category-gates.ts'
import type { PermissionDeclaration } from '../../../src/entry/permission-declarations.ts'
import { loadProductionRelease, type ToolRelease } from '../../../src/entry/tool-release.ts'
import { createActingSettings } from '../../../src/rows/governance/acting-settings.ts'
import { organizationSettingsSource } from '../../../src/rows/governance/organization-settings.ts'
import { mappedDefinition } from '../../../src/rows/governance/session-permission-settings.ts'
import { createTenantSettingsPermissions } from '../../../src/rows/governance/tenant-settings-permissions.ts'
import { toolAssetTarget } from '../../../src/rows/governance/tool-installation-assets.ts'
import { heldSettingsOf } from '../../../src/rows/tool-bindings/extension-settings.ts'

const closed: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closed.splice(0).reverse()) await close()
})

function tenantOf(): TenantId {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: `org_${'1'.repeat(26)}`, account: `acc_${'2'.repeat(26)}` }),
  )
  if (!parsed.ok) throw new Error('tenant fixture')
  return parsed.value
}

type Rule = Readonly<{ pick: string | null; allowedSet: readonly string[] | null }>

type Capability = Readonly<{
  asset: Readonly<{ category: string; name: string }>
  itemId: string
  /** What the version the tenant holds declares. */
  settings: SettingDefinitions
  target(tenantRef: string): SettingsTarget & Readonly<{ kind: 'asset' }>
  release(): ToolRelease | undefined
  declared(tenantRef: string): readonly PermissionDeclaration[]
}>

async function shell(): Promise<Capability> {
  const release = await loadProductionRelease()
  if (release.kind !== 'trusted') throw new Error(JSON.stringify(release))
  const entry = release.manifest.entries.find(value => value.asset.name === 'Shell')
  const permission = entry?.governance.declaration.permissions.find(
    value => value.settings !== null,
  )
  if (entry === undefined || permission === undefined) throw new Error('Shell permission absent')
  const settings: SettingDefinitions | undefined = mappedDefinition({
    declaration: entry.governance.declaration,
    permission,
  })
  if (settings === undefined) throw new Error('Shell Settings definition absent')
  return {
    asset: { category: 'tool', name: 'Shell' },
    itemId: permission.settings!.itemId,
    settings,
    target: tenantRef => toolAssetTarget(entry, tenantRef),
    release: () => release,
    declared: () => [],
  }
}

async function world(organization: Rule | null, own: Rule | null = null, given?: Capability) {
  const capability = given ?? (await shell())
  const { itemId, asset, settings } = capability
  const tenant = tenantOf()
  const tenantRef = tenantCodec.encode(tenant)
  const organizationId = organizationCodec.encode(tenant.organization)
  if (!tenantRef.ok || !organizationId.ok) throw new Error('tenant encoding')
  const route = organizationSettingsSource({
    organizationId: organizationId.value,
    definition: settings,
  })
  const source = await openSourceServiceWorld(
    { seal: async () => ({ kind: 'unavailable' }) },
    undefined,
    route,
    settings,
  )
  closed.push(async () => {
    await source.close()
    rmSync(source.root, { recursive: true, force: true })
  })
  if (organization !== null)
    expect(
      await source.set({
        ...organization,
        allowedSet: organization.allowedSet === null ? null : [...organization.allowedSet],
      }),
    ).toMatchObject({
      kind: 'committed',
    })
  let state: SettingsTargetView['state'] = {
    revision: own === null ? 0 : 1,
    sources: [
      {
        id: 'tenant',
        values:
          own === null
            ? []
            : [
                {
                  itemId,
                  value: {
                    kind: 'value',
                    value: {
                      pick: own.pick,
                      allowedSet: own.allowedSet === null ? null : [...own.allowedSet],
                    },
                  },
                  locked: false,
                },
              ],
      },
    ],
  }
  const view = (): SettingsTargetView => ({
    target: capability.target(tenantRef.value),
    asset: { category: asset.category, name: asset.name },
    enabled: true,
    sources: [
      {
        sourceId: 'tenant',
        ownerRef: 'harness.tool-governance',
        scope: { kind: 'tenant', subjectRef: tenantRef.value },
        authorityRevision: '1',
      },
    ],
    definitionRef: {
      providerId: settings.providerId,
      definitionId: settings.definitionId,
      version: settings.version,
      digest: canonicalDigest(settings).replace(/^sha256:/, ''),
    },
    definition: settings,
    state,
    grants: [{ sourceId: 'tenant', actions: ['set', 'clear'] }],
  })
  const writes: string[] = []
  const calls = { reads: 0, writes: 0 }
  const face = createTenantSettings<string>({
    deploymentRef: 'deployment',
    principals: { admit: async () => 'allowed' },
    catalog: {
      read: async () => ({
        scopeKey: tenantRef.value,
        revision: String(state.revision),
        views: [view()],
        completeness: 'complete',
        unavailableProviders: [],
      }),
      heldTarget: async () => capability.target(tenantRef.value),
    },
    permissions: createTenantSettingsPermissions({
      scope: { deploymentId: 'deployment', logicalServiceId: 'service' },
      storage: {
        read: query => {
          calls.reads += 1
          return source.storage.read(query)
        },
      },
      release: capability.release,
      declared: capability.declared,
    }),
    settle: async () => {},
    writer: {
      async write({ command, beforeWrite }): Promise<TenantSettingsWriteResult> {
        calls.writes += 1
        const refused = await beforeWrite()
        if (refused !== null) return { kind: 'refused', outcome: refused }
        writes.push(JSON.stringify(command.action))
        state = { ...state, revision: state.revision + 1 }
        return {
          kind: 'committed',
          operation: { target: command.target, operationId: command.operationId },
          revision: state.revision,
          changed: true,
        }
      },
    },
  })
  const item = {
    principal: 'login',
    tenant,
    owner: { kind: 'asset', name: asset.name } as const,
    item: itemId,
  }
  return { face, item, writes, calls }
}

it('an organization allowed set without auto: a tenant pick of auto is out of bound and not written, a pick of deny is written', async () => {
  const w = await world({ pick: null, allowedSet: ['deny', 'ask'] })
  const auto = await w.face.set({
    ...w.item,
    operation: 'pick-auto',
    expectedRevision: '0',
    value: { kind: 'permission', pick: 'auto' },
  })
  expect(auto).toEqual({ kind: 'not-writable', reason: 'out-of-bound' })
  expect(w.writes).toEqual([])
  const deny = await w.face.set({
    ...w.item,
    operation: 'pick-deny',
    expectedRevision: '0',
    value: { kind: 'permission', pick: 'deny' },
  })
  expect(deny).toEqual({ kind: 'written', revision: '1' })
  expect(w.writes).toEqual([
    JSON.stringify({ kind: 'set', value: { pick: 'deny', allowedSet: null } }),
  ])
})

it('an organization deny is an active prohibition: a tenant pick that permits the operation is out of bound', async () => {
  const w = await world({ pick: 'deny', allowedSet: null })
  expect(
    await w.face.set({
      ...w.item,
      operation: 'pick-ask',
      expectedRevision: '0',
      value: { kind: 'permission', pick: 'ask' },
    }),
  ).toEqual({ kind: 'not-writable', reason: 'out-of-bound' })
  expect(w.writes).toEqual([])
})

it('an organization locked to deny and ask with a tenant pick of auto shows the effective value ask and that bound', async () => {
  const w = await world(
    { pick: null, allowedSet: ['deny', 'ask'] },
    { pick: 'auto', allowedSet: null },
  )
  const described = await w.face.describe(w.item)
  expect(described).toMatchObject({
    kind: 'described',
    item: {
      kind: 'permission',
      own: 'auto',
      effective: { kind: 'value', value: 'ask', source: 'organization' },
      bound: ['deny', 'ask'],
      editable: { kind: 'yes' },
      default: 'auto',
    },
  })
})

it('an organization deny shows the item prohibited by the organization and not editable', async () => {
  const w = await world({ pick: 'deny', allowedSet: null }, { pick: 'auto', allowedSet: null })
  expect(await w.face.describe(w.item)).toMatchObject({
    kind: 'described',
    item: {
      kind: 'permission',
      own: 'auto',
      effective: { kind: 'prohibited', by: 'organization' },
      bound: null,
      editable: { kind: 'no', reason: 'prohibited-above' },
    },
  })
})

it('without any organization value the effective value is the tenant pick from the tenant layer', async () => {
  const w = await world(null, { pick: 'auto', allowedSet: null })
  expect(await w.face.describe(w.item)).toMatchObject({
    kind: 'described',
    item: { effective: { kind: 'value', value: 'auto', source: 'tenant' }, bound: null },
  })
})

const ENDPOINT = { category: 'mcp-server', name: 'docs' } as const
const TEMPLATE: CategoryGateTemplate = {
  category: ENDPOINT.category,
  ownerId: 'harness.mcp',
  gates: [
    { id: 'invoke', title: '调用动作', description: '管 {name} 的动作。', default: 'ask' },
    {
      id: 'content',
      title: '看内容',
      description: '{name} 看得到内容。',
      default: 'deny',
      standing: true,
    },
  ],
}
const text = (id: string) => ({
  id,
  groupId: 'own',
  category: 'preference' as const,
  presentation: {
    title: id,
    description: id,
    impact: id,
    clear: id,
    adoption: 'next-read' as const,
  },
  valueSchema: { type: 'string' },
  default: { kind: 'value' as const, value: 'here' },
  merge: 'override' as const,
  sensitivity: 'ordinary' as const,
})
/** An endpoint whose version declares these settings of its own beside its gates. */
const endpointSettings = (version: string, ...own: string[]) =>
  gatedSettings(TEMPLATE, ENDPOINT.name, {
    providerId: 'harness.mcp',
    definitionId: 'own',
    version,
    groups: [{ id: 'own', parentId: null, title: 'own', description: 'own', order: 1 }],
    items: own.map(text),
  })

/** An endpoint, the settings its version declares and those its governance declaration was made of, if one stands. */
function endpoint(settings: SettingDefinitions) {
  const now = { declaredOf: undefined as SettingDefinitions | undefined }
  const capability: Capability = {
    asset: ENDPOINT,
    itemId: 'invoke',
    settings,
    target: scopeRef => ({ kind: 'asset', holdingRef: 'endpoint-docs', scopeRef }),
    release: () => undefined,
    declared: tenantRef => {
      if (now.declaredOf === undefined) return []
      const stored = storedCategoryGateRelease(
        {
          category: ENDPOINT.category,
          name: ENDPOINT.name,
          assetRef: 'endpoint-docs',
          version: '1',
        } as Parameters<typeof storedCategoryGateRelease>[0],
        now.declaredOf,
      )
      if (stored === undefined) throw new Error('gate declaration fixture')
      return [
        {
          asset: ENDPOINT,
          definition: null,
          governance: stored.release,
          holdingRef: 'endpoint-docs',
          tenantRef,
        },
      ]
    },
  }
  return { capability, now }
}

const list = (w: Awaited<ReturnType<typeof world>>) =>
  w.face.list({
    principal: 'login',
    tenant: w.item.tenant,
    scope: { kind: 'asset', asset: ENDPOINT },
    after: null,
    limit: 10,
  })

it('with no governance declaration a permission item is a permission item that says so, and the page beside it is read, with no read of a store', async () => {
  const { capability } = endpoint(endpointSettings('1', 'address'))
  const w = await world(null, { pick: 'auto', allowedSet: null }, capability)
  const listed = await list(w)
  if (listed.kind !== 'listed') throw new Error(JSON.stringify(listed))
  const rows = new Map(listed.items.map(item => [item.item, item]))
  expect(rows.get('address')).toMatchObject({
    kind: 'ordinary',
    effective: { value: { kind: 'set', value: 'here' } },
    editable: { kind: 'yes' },
  })
  const gate = rows.get('invoke')
  expect(gate).toMatchObject({
    kind: 'permission',
    declaration: { title: '调用动作', purpose: '管 docs 的动作。' },
    default: 'ask',
    own: 'auto',
    targets: [],
    effective: { kind: 'undeclared' },
    bound: null,
    editable: { kind: 'no', reason: 'not-a-source' },
  })
  if (gate?.kind !== 'permission') throw new Error('the gate row')
  expect(gate.choices.map(({ value, permitsOperation }) => [value, permitsOperation])).toEqual([
    ['deny', false],
    ['ask', true],
    ['auto', true],
  ])
  expect(rows.get('content')).toMatchObject({
    kind: 'permission',
    default: 'deny',
    own: null,
    choices: [
      { value: 'deny', label: '不允许', permitsOperation: false },
      { value: 'auto', label: '允许', permitsOperation: true },
    ],
  })
  expect(w.calls.reads).toBe(0)
})

it('with no governance declaration a permission item takes no write of any kind, and the writer is not asked', async () => {
  const { capability } = endpoint(endpointSettings('1', 'address'))
  const w = await world(null, { pick: 'auto', allowedSet: null }, capability)
  const at = { ...w.item, expectedRevision: '1' }
  const refused = { kind: 'not-writable', reason: 'not-a-source' }
  const values = [
    { kind: 'permission', pick: 'deny' },
    { kind: 'ordinary', value: { pick: 'auto', allowedSet: null } },
  ] as const
  for (const value of values)
    expect(await w.face.set({ ...at, operation: `set-${value.kind}`, value })).toEqual(refused)
  expect(await w.face.clear({ ...at, operation: 'clear' })).toEqual(refused)
  expect(w.calls).toEqual({ reads: 0, writes: 0 })
})

it('a declaration of the version before does not interpret the settings of the one held: undeclared until the new one stands', async () => {
  const first = endpointSettings('1', 'address')
  const second = endpointSettings('2', 'address', 'timeout')
  const { capability, now } = endpoint(second)
  now.declaredOf = first
  const w = await world(null, { pick: 'auto', allowedSet: null }, capability)
  const effective = async () => {
    const read = await w.face.describe(w.item)
    return read.kind === 'described' && read.item.kind === 'permission' ? read.item.effective : read
  }
  expect(await effective()).toEqual({ kind: 'undeclared' })
  now.declaredOf = second
  expect(await effective()).toEqual({ kind: 'value', value: 'auto', source: 'tenant' })
})

it('AS-28 with no governance declaration an agent still reads a permission item by name alone, and writes nothing to it', async () => {
  const { capability } = endpoint(endpointSettings('1', 'address'))
  const w = await world(null, { pick: 'auto', allowedSet: null }, capability)
  const held = heldSettingsOf({
    acting: createActingSettings(w.face),
    principal: 'login',
    tenant: w.item.tenant,
    describe: async () => ({ kind: 'asset' }) as ManagedAsset,
    secrets: () => undefined,
  })
  const rows = await held.list(ENDPOINT)
  if (typeof rows === 'string') throw new Error(rows)
  expect(rows.find(row => row.item === 'invoke')).toEqual({
    kind: 'permission',
    item: 'invoke',
    title: '调用动作',
    revision: '1',
  })
  expect(rows.find(row => row.item === 'address')).toMatchObject({ kind: 'ordinary' })
  expect(JSON.stringify(rows)).not.toContain('allowedSet')
  const change = { kind: 'set', value: { pick: 'auto', allowedSet: null } } as const
  const write = { asset: ENDPOINT, item: 'invoke', operation: 'grab', revision: '1' }
  expect(await held.write({ ...write, change })).toBe('not-a-source')
  expect(w.calls.writes).toBe(0)
})
