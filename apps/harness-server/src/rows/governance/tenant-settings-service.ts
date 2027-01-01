import { Service, type Context } from '@deepseek-ai/cordis'
import { capabilityId } from '@omne-harness/assets'
import { referenceAdmissionCheck } from '@omne-harness/authorization'
import type { GovernanceScope } from '@omne-harness/governance-contract'
import type { PrincipalVerifier, TenantStandingSource } from '@omne-harness/identity'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  createTenantSettings,
  type AssetTarget,
  type SettingsChange,
  type WriteOutcome,
  type SettingView,
  type TenantSettings,
  type TenantSettingsAssetRef,
} from '@omne-harness/settings'
import type { SqlStorage } from '@omne-harness/sql-contract'
import type { CategoryGateTemplate } from '../../entry/category-gates.ts'
import { type PermissionDeclaration } from '../../entry/permission-declarations.ts'
import type { ToolRelease } from '../../entry/tool-release.ts'
import { searchConfigurationSelectionSchema } from '../web-search/category.ts'
import type { DeclaredAsset } from '../settings/tenant-secrets.ts'
import { createSettingsGuard, type CardsReader } from '../authorization/settings-access.ts'
import { actingAdmit, createActingSettings, type ActingSettings } from './acting-settings.ts'
import type { TenantGovernanceHost } from './tenant-host.ts'
import { setValuesIn, type SetValues } from './tenant-settings-write.ts'
import { withUnasked } from '../agent-adoptions/unasked.ts'
import { createTenantSettingsPermissions } from './tenant-settings-permissions.ts'
import { createSettingsRevisions, type SettingsRevisions } from './settings-revisions.ts'

type Face = TenantSettings<unknown>
export type SettingsChanges = (tenantRef: string, listener: () => void) => () => void

/** @owner apps/harness-server/src/rows/governance */
export abstract class TenantSettingsService extends Service implements Face {
  static readonly provide = 'tenantSettings'
  constructor(ctx: Context) {
    super(ctx, TenantSettingsService.provide)
  }
  abstract readonly list: Face['list']
  abstract readonly describe: Face['describe']
  abstract readonly set: Face['set']
  abstract readonly clear: Face['clear']
  abstract readonly changes: SettingsChanges
  abstract readonly noteSecretWrite: (tenant: TenantId) => Promise<void>
}
export const tenantSettingsKey = TenantSettingsService.provide

/** @owner apps/harness-server/src/rows/governance */
export abstract class TenantActingSettingsService extends Service implements ActingSettings {
  static readonly provide = 'tenantActingSettings'
  constructor(ctx: Context) {
    super(ctx, TenantActingSettingsService.provide)
  }
  abstract readonly list: ActingSettings['list']
  abstract readonly write: ActingSettings['write']
}
export const tenantActingSettingsKey = TenantActingSettingsService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    tenantSettings: TenantSettingsService
    tenantAssetSettings: TenantAssetSettingsService
    tenantActingSettings: TenantActingSettingsService
  }
}

function tenantRefOf(tenant: TenantId): string | undefined {
  const encoded = tenantCodec.encode(tenant)
  return encoded.ok ? encoded.value : undefined
}

class TenantSettingsImpl extends TenantSettingsService {
  readonly list: Face['list']
  readonly describe: Face['describe']
  readonly set: Face['set']
  readonly clear: Face['clear']
  readonly changes: SettingsChanges
  readonly noteSecretWrite: TenantSettingsService['noteSecretWrite']
  constructor(
    ctx: Context,
    face: Face,
    host: Pick<TenantGovernanceHost, 'settings'>,
    revisions: SettingsRevisions,
  ) {
    super(ctx)
    const named = withUnasked(ctx)
    this.list = async input => {
      const page = await face.list(input)
      return page.kind === 'listed'
        ? { ...page, items: await named(input.tenant, page.items) }
        : page
    }
    this.describe = async input => {
      const read = await face.describe(input)
      if (read.kind !== 'described') return read
      const [item = read.item] = await named(input.tenant, [read.item])
      return { ...read, item }
    }
    this.set = input => noted(revisions, input.tenant, face.set(input))
    this.clear = input => noted(revisions, input.tenant, face.clear(input))
    this.changes = (tenantRef, listener) => revisions.changes(tenantRef, listener)
    this.noteSecretWrite = async tenant => {
      const tenantRef = tenantRefOf(tenant)
      if (tenantRef === undefined) return
      try {
        const settings = await host.settings(tenantRef)
        await settings?.secretWritten()
      } catch {
        // A revision that failed to land leaves other processes until their next read.
      }
      revisions.local(tenantRef)
    }
  }
}

async function noted<T extends Readonly<{ kind: string }>>(
  revisions: SettingsRevisions,
  tenant: TenantId,
  write: Promise<T>,
): Promise<T> {
  const outcome = await write
  if (outcome.kind === 'written' || outcome.kind === 'unknown') {
    const tenantRef = tenantRefOf(tenant)
    if (tenantRef !== undefined) revisions.local(tenantRef)
  }
  return outcome
}

class TenantActingSettingsImpl extends TenantActingSettingsService {
  readonly list: ActingSettings['list']
  readonly write: ActingSettings['write']
  constructor(ctx: Context, acting: ActingSettings, revisions: SettingsRevisions) {
    super(ctx)
    this.list = input => acting.list(input)
    this.write = input => noted(revisions, input.tenant, acting.write(input))
  }
}

export type TenantSettingsServiceOptions = Readonly<{
  host: Pick<TenantGovernanceHost, 'settings' | 'assets'>
  scope: Pick<GovernanceScope, 'deploymentId' | 'logicalServiceId'>
  storage: Pick<SqlStorage, 'read'>
  release(): ToolRelease | undefined
  declared?(tenantRef: string): readonly PermissionDeclaration[]
  categoryGates?: readonly CategoryGateTemplate[]
  identity: Readonly<{ verifier: PrincipalVerifier; standing: TenantStandingSource }>
  active(): boolean
  cards?: CardsReader
  validateWrite?: (tenant: TenantId, command: SettingsChange) => Promise<WriteOutcome | null>
  readRevision?(tenantRef: string): Promise<string | undefined>
}>

const unavailable = { kind: 'rejected', reason: 'unavailable' } as const

export function settingsHoldingOf(host: Pick<TenantGovernanceHost, 'assets'>) {
  return async (
    tenant: TenantId,
    target: AssetTarget,
  ): Promise<TenantSettingsAssetRef | undefined> => {
    const tenantRef = tenantCodec.encode(tenant)
    const assets = tenantRef.ok ? await host.assets(tenantRef.value) : undefined
    if (assets === undefined) throw new Error('the assets of the tenant are unavailable')
    const read = await assets.readHolding({
      holdingRef: target.holdingRef,
      scopeRef: target.scopeRef,
    })
    if (read.kind === 'absent') return undefined
    if (read.kind !== 'holding') throw new Error(`the holding cannot be read: ${read.reason}`)
    return read.holding.state === 'held'
      ? { category: read.holding.category, name: read.holding.name }
      : undefined
  }
}

export function settingsHeldTarget(host: Pick<TenantGovernanceHost, 'assets'>) {
  return async (
    tenant: TenantId,
    asset: TenantSettingsAssetRef,
  ): Promise<AssetTarget | undefined> => {
    const capability = capabilityId(asset.category, asset.name)
    if (!capability.ok) return undefined
    const tenantRef = tenantCodec.encode(tenant)
    const assets = tenantRef.ok ? await host.assets(tenantRef.value) : undefined
    if (assets === undefined) throw new Error('the assets of the tenant are unavailable')
    const read = await assets.readHeldCapability({ capability: capability.id })
    if (read.kind === 'absent') return undefined
    if (read.kind !== 'holding') throw new Error(`the holding cannot be read: ${read.reason}`)
    return read.holding.state === 'held' && read.selected?.definitionRef != null
      ? { kind: 'asset', holdingRef: read.holding.holdingRef, scopeRef: read.holding.scopeRef }
      : undefined
  }
}

type Admit = Parameters<typeof createTenantSettings<unknown>>[0]['principals']['admit']

function guardedAdmit(options: TenantSettingsServiceOptions): Admit {
  const admission = referenceAdmissionCheck({ ...options.identity, permits: null })
  const { cards } = options
  const guard = createSettingsGuard(
    () => (options.active() ? admission : undefined),
    cards === undefined ? undefined : () => (options.active() ? cards() : undefined),
  )
  return async input => (await guard.qualify(input)).kind
}

export function createTenantSettingsFace(
  options: TenantSettingsServiceOptions,
  admit: Admit = guardedAdmit(options),
): Face {
  const settingsOf = async (tenant: TenantId) => {
    const tenantRef = tenantCodec.encode(tenant)
    return tenantRef.ok ? options.host.settings(tenantRef.value) : undefined
  }
  return createTenantSettings<unknown>({
    deploymentRef: options.scope.deploymentId,
    principals: { admit },
    catalog: {
      async read(tenant, request) {
        const settings = await settingsOf(tenant)
        return settings === undefined ? unavailable : settings.read(request)
      },
      holdingOf: settingsHoldingOf(options.host),
      heldTarget: settingsHeldTarget(options.host),
    },
    permissions: createTenantSettingsPermissions(options),
    writer: {
      async write(input) {
        const settings = await settingsOf(input.tenant)
        if (settings === undefined) return unavailable
        return settings.writer.write({
          ...input,
          beforeWrite: async () => {
            const prior = await input.beforeWrite()
            return prior ?? (await options.validateWrite?.(input.tenant, input.command)) ?? null
          },
        })
      },
    },
  })
}

export function provideTenantSettings(ctx: Context, given: TenantSettingsServiceOptions) {
  const options: TenantSettingsServiceOptions = {
    ...given,
    validateWrite: async (tenant, command) => {
      const prior = await given.validateWrite?.(tenant, command)
      if (prior !== undefined && prior !== null) return prior
      if (command.itemId !== 'searchConfiguration' || command.target.kind !== 'asset') return null
      const asset = await settingsHoldingOf(given.host)(tenant, command.target)
      if (asset?.category !== 'tool' || asset.name !== 'Web') return null
      if (command.action.kind !== 'set') return null
      const parsed = searchConfigurationSelectionSchema.safeParse(command.action.value)
      if (!parsed.success) return { kind: 'invalid' }
      const service = ctx.get('webSearchConfigurations', false)
      if (service === undefined) return { kind: 'unavailable' }
      try {
        const result = await service.validateSelection({ tenant, selection: parsed.data })
        return result.kind === 'valid' ? null : { kind: 'not-visible' }
      } catch {
        return { kind: 'unavailable' }
      }
    },
  }
  const revisions = createSettingsRevisions({
    host: options.host,
    read: options.readRevision ?? (() => Promise.resolve(undefined)),
  })
  new TenantSettingsImpl(ctx, createTenantSettingsFace(options), options.host, revisions)
  new TenantAssetSettingsImpl(
    ctx,
    createTenantSettingsFace(options, async () => (options.active() ? 'allowed' : 'unavailable')),
    revisions,
    declaredOf(options),
    holdingValuesOf(options),
    declaredHoldingOf(options),
  )
  const acting = actingAdmit(options.identity, options.active)
  new TenantActingSettingsImpl(
    ctx,
    createActingSettings(createTenantSettingsFace(options, input => acting(input))),
    revisions,
  )
  return revisions
}

export type AssetSettingsQuery =
  | Readonly<{ tenant: TenantId; category: string }>
  | Readonly<{ tenant: TenantId; asset: TenantSettingsAssetRef }>
  | Readonly<{ tenant: TenantId; independent: true }>

/** @owner apps/harness-server/src/rows/governance */
export abstract class TenantAssetSettingsService extends Service {
  static readonly provide = 'tenantAssetSettings'
  constructor(ctx: Context) {
    super(ctx, TenantAssetSettingsService.provide)
  }
  abstract readonly items: (
    query: AssetSettingsQuery,
  ) => Promise<readonly SettingView[] | 'unknown'>
  /** Moves whenever a setting or secret of the tenant changes, here or in another process. */
  abstract readonly revision: (tenant: TenantId) => string | undefined
  abstract readonly declared: (tenant: TenantId) => Promise<readonly DeclaredAsset[] | 'unknown'>
  abstract readonly valuesOf: HoldingValues
  abstract readonly declaredHolding: DeclaredHolding
}

/** What the organization and the tenant set for one holding, by a read of it alone that commits nothing: every call of a tool asks. Empty when it is not held. */
export type HoldingValues = (tenant: TenantId, holdingRef: string) => Promise<SetValues>

type HoldingReadOptions = Readonly<{
  host: Pick<TenantGovernanceHost, 'settings'>
  scope: Pick<GovernanceScope, 'deploymentId'>
}>

function holdingViewOf(options: HoldingReadOptions) {
  return async (tenant: TenantId, holdingRef: string) => {
    const scopeRef = tenantRefOf(tenant)
    if (scopeRef === undefined) return 'unknown' as const
    const settings = await options.host.settings(scopeRef)
    const basis = await settings?.read({
      deploymentRef: options.scope.deploymentId,
      mode: 'management',
      targets: [{ kind: 'asset', holdingRef, scopeRef }],
      selectionRef: null,
    })
    if (basis === undefined || 'kind' in basis || basis.completeness !== 'complete')
      return 'unknown' as const
    return basis.views.find(
      ({ target }) => target.kind === 'asset' && target.holdingRef === holdingRef,
    )
  }
}

/** The settings declaration of one held asset, read for it alone; undefined when it is not held or declares none. */
export type DeclaredHolding = (
  tenant: TenantId,
  asset: TenantSettingsAssetRef,
) => Promise<DeclaredAsset | undefined | 'unknown'>

export function declaredHoldingOf(
  options: HoldingReadOptions & Readonly<{ host: Pick<TenantGovernanceHost, 'assets'> }>,
): DeclaredHolding {
  const heldTarget = settingsHeldTarget(options.host)
  const viewOf = holdingViewOf(options)
  return async (tenant, asset) => {
    try {
      const target = await heldTarget(tenant, asset)
      if (target === undefined) return undefined
      const view = await viewOf(tenant, target.holdingRef)
      if (view === 'unknown') return view
      if (view === undefined) return undefined
      const { providerId, definitionId } = view.definition
      return {
        ref: { asset: { ...asset }, holding: { providerId, definitionId } },
        definition: view.definition,
        holdingRef: target.holdingRef,
      }
    } catch {
      return 'unknown'
    }
  }
}

export function holdingValuesOf({
  host,
}: Readonly<{ host: Pick<TenantGovernanceHost, 'assets' | 'settings'> }>): HoldingValues {
  const holdingOf = settingsHoldingOf(host)
  return async (tenant, holdingRef) => {
    const scopeRef = tenantRefOf(tenant)
    if (scopeRef === undefined) return 'unknown'
    const target = { kind: 'asset', holdingRef, scopeRef } as const
    try {
      if ((await holdingOf(tenant, target)) === undefined) return {}
      return setValuesIn((await (await host.settings(scopeRef))?.layersOf(target)) ?? 'unknown')
    } catch {
      return 'unknown'
    }
  }
}

function declaredOf(options: TenantSettingsServiceOptions): TenantAssetSettingsService['declared'] {
  const holdingOf = settingsHoldingOf(options.host)
  return async tenant => {
    const tenantRef = tenantCodec.encode(tenant)
    const settings = tenantRef.ok ? await options.host.settings(tenantRef.value) : undefined
    if (settings === undefined) return 'unknown'
    try {
      const basis = await settings.read({
        deploymentRef: options.scope.deploymentId,
        mode: 'management',
        targets: [],
        selectionRef: null,
      })
      if ('kind' in basis || basis.completeness !== 'complete') return 'unknown'
      const found: DeclaredAsset[] = []
      for (const view of basis.views) {
        if (view.target.kind !== 'asset') continue
        const asset = await holdingOf(tenant, view.target)
        const { providerId, definitionId } = view.definition
        if (asset !== undefined)
          found.push({
            ref: { asset, holding: { providerId, definitionId } },
            definition: view.definition,
            holdingRef: view.target.holdingRef,
          })
      }
      return found
    } catch {
      return 'unknown'
    }
  }
}
export const tenantAssetSettingsKey = TenantAssetSettingsService.provide

const ITEMS_PAGE = 100

class TenantAssetSettingsImpl extends TenantAssetSettingsService {
  readonly items: TenantAssetSettingsService['items']
  readonly revision: TenantAssetSettingsService['revision']
  readonly declared: TenantAssetSettingsService['declared']
  readonly valuesOf: HoldingValues
  readonly declaredHolding: DeclaredHolding
  constructor(
    ctx: Context,
    face: Face,
    revisions: SettingsRevisions,
    declared: TenantAssetSettingsService['declared'],
    valuesOf: HoldingValues,
    declaredHolding: DeclaredHolding,
  ) {
    super(ctx)
    this.items = async query => {
      const { tenant } = query
      const scope =
        'category' in query
          ? { kind: 'asset' as const, category: query.category }
          : 'asset' in query
            ? { kind: 'asset' as const, asset: query.asset }
            : { kind: 'independent' as const }
      const found: SettingView[] = []
      let after: string | null = null
      do {
        const page = await face.list({
          principal: null,
          tenant,
          scope,
          after,
          limit: ITEMS_PAGE,
        })
        if (page.kind !== 'listed' || page.completeness !== 'complete') return 'unknown'
        found.push(...page.items)
        after = page.next
      } while (after !== null)
      return found
    }
    this.revision = tenant => {
      const tenantRef = tenantRefOf(tenant)
      return tenantRef === undefined ? undefined : revisions.stamp(tenantRef)
    }
    this.declared = declared
    this.valuesOf = valuesOf
    this.declaredHolding = declaredHolding
  }
}
