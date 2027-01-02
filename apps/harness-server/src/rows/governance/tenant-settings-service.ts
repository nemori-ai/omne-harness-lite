import { Service, type Context } from '@deepseek-ai/cordis'
import { capabilityId } from '@omne-harness/assets'
import { referenceAdmissionCheck } from '@omne-harness/authorization'
import type { GovernanceScope } from '@omne-harness/governance-contract'
import type { PrincipalVerifier, TenantStandingSource } from '@omne-harness/identity'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  createTenantSettings,
  everyPage,
  type AssetTarget,
  type SettingsChange,
  type WriteOutcome,
  type SettingView,
  type SettingsPageRequest,
  type PageRead,
  type TenantSettings,
  type TenantSettingsFace,
  type TenantSettingsAssetRef,
} from '@omne-harness/settings'
import type { SqlStorage } from '@omne-harness/sql-contract'
import type { CategoryGateTemplate } from '../../entry/category-gates.ts'
import type { PermissionDeclaration } from '../../entry/permission-declarations.ts'
import type { ToolRelease } from '../../entry/tool-release.ts'
import { searchConfigurationSelectionSchema } from '../web-search/category.ts'
import type { DeclaredAsset } from '../settings/tenant-secrets.ts'
import { createSettingsGuard, type CardsReader } from '../authorization/settings-access.ts'
import { actingAdmit, createActingSettings, type ActingSettings } from './acting-settings.ts'
import { refusalIn, type RefusalRead } from './declaration-refusals.ts'
import { catalogReading, type CatalogReading } from './catalog-reading.ts'
import type { TenantGovernanceHost } from './tenant-host.ts'
import { setValuesIn, type SetValues } from './tenant-settings-write.ts'
import { createTenantSettingsPermissions } from './tenant-settings-permissions.ts'
import { createSettingsRevisions, type SettingsRevisions } from './settings-revisions.ts'

type Face = TenantSettingsFace<unknown>
export type SettingsChanges = (tenantRef: string, listener: () => void) => () => void

/** @owner apps/harness-server/src/rows/governance */
export abstract class TenantSettingsService extends Service implements TenantSettings<unknown> {
  static readonly provide = 'tenantSettings'
  constructor(ctx: Context) {
    super(ctx, TenantSettingsService.provide)
  }
  abstract readonly list: (
    input: Parameters<Face['list']>[0],
    reading?: CatalogReading,
  ) => ReturnType<Face['list']>
  /** A reading for one request: its lists given this one capture the catalog once between them. */
  abstract readonly reading: () => CatalogReading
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
  readonly list: TenantSettingsService['list']
  readonly reading: TenantSettingsService['reading']
  readonly describe: Face['describe']
  readonly set: Face['set']
  readonly clear: Face['clear']
  readonly changes: SettingsChanges
  readonly noteSecretWrite: TenantSettingsService['noteSecretWrite']
  constructor(
    ctx: Context,
    faceOver: FaceOver,
    read: CatalogReading['read'],
    host: Pick<TenantGovernanceHost, 'settings'>,
    revisions: SettingsRevisions,
    named: NamedItems = async (_, items) => items,
  ) {
    super(ctx)
    const face = faceOver()
    this.list = async (input, reading) => {
      const page = await faceOver(reading).list(input)
      return page.kind === 'listed'
        ? { ...page, items: await named(input.tenant, page.items) }
        : page
    }
    this.reading = () => catalogReading(read)
    this.describe = async input => {
      const found = await face.describe(input)
      if (found.kind !== 'described') return found
      const [item = found.item] = await named(input.tenant, [found.item])
      return { ...found, item }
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

type NamedItems = (
  tenant: TenantId,
  items: readonly SettingView[],
) => Promise<readonly SettingView[]>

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
  named?: NamedItems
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

function settingsOf({ host }: Pick<TenantSettingsServiceOptions, 'host'>, tenant: TenantId) {
  const tenantRef = tenantRefOf(tenant)
  return tenantRef === undefined ? Promise.resolve(undefined) : host.settings(tenantRef)
}

function catalogOf(options: Pick<TenantSettingsServiceOptions, 'host'>): CatalogReading {
  return {
    async read(tenant, request) {
      const settings = await settingsOf(options, tenant)
      return settings === undefined ? unavailable : settings.read(request)
    },
  }
}

export function createTenantSettingsFace(
  options: TenantSettingsServiceOptions,
  admit: Admit = guardedAdmit(options),
  reading: CatalogReading = catalogOf(options),
): Face {
  return createTenantSettings<unknown>({
    deploymentRef: options.scope.deploymentId,
    principals: { admit },
    catalog: { read: reading.read, heldTarget: settingsHeldTarget(options.host) },
    permissions: createTenantSettingsPermissions(options),
    writer: {
      async write(input) {
        const settings = await settingsOf(options, input.tenant)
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
    async settle({ tenant, target }) {
      await (await settingsOf(options, tenant))?.settle(target)
    },
  })
}

/** The settings as one admission opens them, over a reading of the catalog where the caller has one. */
type FaceOver = (reading?: CatalogReading) => Face
const faceOver = (options: TenantSettingsServiceOptions, admit: Admit): FaceOver => {
  const own = createTenantSettingsFace(options, admit)
  return reading =>
    reading === undefined ? own : createTenantSettingsFace(options, admit, reading)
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
  new TenantSettingsImpl(
    ctx,
    faceOver(options, guardedAdmit(options)),
    catalogOf(options).read,
    options.host,
    revisions,
    options.named,
  )
  new TenantAssetSettingsImpl(
    ctx,
    faceOver(options, async () => (options.active() ? 'allowed' : 'unavailable')),
    revisions,
    declaredOf(options),
    holdingValuesOf(options),
    declaredHoldingOf(options),
    refusalIn(options.host),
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
  | Readonly<{ tenant: TenantId; page: SettingsPageRequest }>

export type SettledView = Exclude<SettingView, { kind: 'unsettled' }>
const isSettled = (view: SettingView): view is SettledView => view.kind !== 'unsettled'

/** @owner apps/harness-server/src/rows/governance */
export abstract class TenantAssetSettingsService extends Service {
  static readonly provide = 'tenantAssetSettings'
  constructor(ctx: Context) {
    super(ctx, TenantAssetSettingsService.provide)
  }
  abstract readonly items: (
    query: AssetSettingsQuery,
    reading?: CatalogReading,
  ) => Promise<readonly SettledView[] | 'unknown'>
  abstract readonly rows: (
    query: AssetSettingsQuery,
    reading?: CatalogReading,
  ) => Promise<readonly SettingView[] | 'unknown'>
  /** Moves whenever a setting or secret of the tenant changes, here or in another process. */
  abstract readonly revision: (tenant: TenantId) => string | undefined
  abstract readonly declared: (
    tenant: TenantId,
    reading?: CatalogReading,
    page?: SettingsPageRequest,
  ) => Promise<readonly DeclaredAsset[] | 'unknown'>
  abstract readonly valuesOf: HoldingValues
  abstract readonly declaredHolding: DeclaredHolding
  abstract readonly refusalOf: RefusalRead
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

function declaredAs(
  { category, name }: TenantSettingsAssetRef,
  { holdingRef }: AssetTarget,
  definition: DeclaredAsset['definition'],
): DeclaredAsset {
  const { providerId, definitionId } = definition
  return {
    ref: { asset: { category, name }, holding: { providerId, definitionId } },
    holdingRef,
    definition,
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
      return declaredAs(asset, target, view.definition)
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
  const catalog = catalogOf(options)
  async function declaredOn(
    reading: CatalogReading,
    tenant: TenantId,
    page: SettingsPageRequest,
  ): Promise<PageRead<DeclaredAsset> | undefined> {
    const basis = await reading.read(tenant, {
      deploymentRef: options.scope.deploymentId,
      mode: 'management',
      targets: [],
      selectionRef: null,
      page,
    })
    if ('kind' in basis || basis.completeness !== 'complete') return undefined
    const items: DeclaredAsset[] = []
    for (const { target, asset, definition } of basis.views) {
      if (target.kind !== 'asset') continue
      if (asset === undefined) return undefined
      items.push(declaredAs(asset, target, definition))
    }
    const { next = null, extent } = basis.page ?? {}
    return { items, next, extent, completeness: 'complete' }
  }
  return async (tenant, reading = catalog, page) => {
    try {
      const read =
        page === undefined
          ? await everyPage(after =>
              declaredOn(reading, tenant, { kind: 'asset', after, limit: PAGE_TARGETS }),
            )
          : await declaredOn(reading, tenant, page)
      return read?.items ?? 'unknown'
    } catch {
      return 'unknown'
    }
  }
}
export const tenantAssetSettingsKey = TenantAssetSettingsService.provide

const PAGE_TARGETS = 100

async function rowsOfOne(list: (after: string | null) => ReturnType<Face['list']>) {
  const found: SettingView[] = []
  let after: string | null = null
  do {
    const page = await list(after)
    if (page.kind !== 'listed' || page.completeness !== 'complete') return 'unknown'
    found.push(...page.items)
    after = page.next
  } while (after !== null)
  return found
}

class TenantAssetSettingsImpl extends TenantAssetSettingsService {
  readonly items: TenantAssetSettingsService['items']
  readonly rows: TenantAssetSettingsService['rows']
  readonly revision: TenantAssetSettingsService['revision']
  readonly declared: TenantAssetSettingsService['declared']
  readonly valuesOf: HoldingValues
  readonly declaredHolding: DeclaredHolding
  readonly refusalOf: RefusalRead
  constructor(
    ctx: Context,
    faceOver: FaceOver,
    revisions: SettingsRevisions,
    declared: TenantAssetSettingsService['declared'],
    valuesOf: HoldingValues,
    declaredHolding: DeclaredHolding,
    refusalOf: RefusalRead,
  ) {
    super(ctx)
    this.rows = async (query, reading) => {
      const { tenant } = query
      const face = faceOver(reading)
      const rowsOn = async (page: SettingsPageRequest, withoutPermissions?: true) => {
        const read = await face.page({
          principal: null,
          tenant,
          page,
          ...(withoutPermissions && { withoutPermissions }),
        })
        return read.kind === 'page' && read.completeness === 'complete' ? read : undefined
      }
      if ('page' in query) return (await rowsOn(query.page, true))?.items ?? 'unknown'
      if ('asset' in query) {
        const scope = { kind: 'asset' as const, asset: query.asset }
        return rowsOfOne(after =>
          face.list({ principal: null, tenant, scope, after, limit: PAGE_TARGETS }),
        )
      }
      const scope =
        'category' in query
          ? { kind: 'asset' as const, categories: [query.category] }
          : { kind: 'independent' as const }
      const whole = await everyPage(after => rowsOn({ ...scope, after, limit: PAGE_TARGETS }))
      return whole?.items ?? 'unknown'
    }
    this.items = async (query, reading) => {
      const rows = await this.rows(query, reading)
      return rows !== 'unknown' && rows.every(isSettled) ? rows : 'unknown'
    }
    this.revision = tenant => {
      const tenantRef = tenantRefOf(tenant)
      return tenantRef === undefined ? undefined : revisions.stamp(tenantRef)
    }
    this.declared = declared
    this.valuesOf = valuesOf
    this.declaredHolding = declaredHolding
    this.refusalOf = refusalOf
  }
}
