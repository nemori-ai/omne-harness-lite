import { Service, type Context, type Plugin } from '@deepseek-ai/cordis'
import {
  admitCategory,
  capabilityId,
  categoryViewOf,
  heldPoint,
  scopeOfLayer,
  type JsonValue,
  type OfficialAsset,
  type PackageReader,
  type CategoryContribution,
  type HeldHolding,
  type HeldItem,
  type HeldPoint,
  type HeldReading,
  type CategoryReading,
  type CategoryAsker,
  type CategoryView,
  type TenantManagement,
  type TenantPublishing,
  type TenantCheckOutcome,
  type TenantCheckRequest,
  type TenantPublishOutcome,
  type TenantPublishRequest,
} from '@omne-harness/assets'
import {
  candidates,
  declare,
  deployment,
  type Contract,
  type Entry,
  type Instance,
  list,
  type Registry,
  type Scope,
  standingOf,
} from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  independentDefinition,
  onePerKey,
  settingsKeyOf,
  type createSettingsRegistry,
  type IndependentSettingsView,
  type SettingDefinitions,
} from '@omne-harness/settings'
import { AssetCategoryContributionsService } from './external.ts'
import {
  ASSET_CATEGORIES_POINT,
  assetCategoriesKey,
  assetChangesKey,
  assetManagementKey,
  assetPublishingKey,
  createHeldSync,
  heldEntry,
  independentSettingsKey,
} from './index.ts'

export const assetCategoriesContract: Contract = Object.freeze({
  name: ASSET_CATEGORIES_POINT,
  title: '资产的类别',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the category name',
  gives: 'the contribution of one category: its body contract, how it is shown, and its point',
  caller: 'none',
  item: Object.freeze({
    kind: 'pure',
    fields: Object.freeze({
      category: 'string',
      point: 'string',
      contract: 'object',
      display: 'object',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one category of asset a tenant can hold',
      fields: Object.freeze({
        category: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the name of the category; it is the key too',
        }),
        point: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the point its held definitions are put on',
        }),
        contract: Object.freeze({
          shape: Object.freeze({
            kind: 'object',
            says: 'how a body of this category is read and judged',
            fields: Object.freeze({
              category: Object.freeze({
                shape: Object.freeze({ kind: 'text' }),
                says: 'must equal the category key',
              }),
              schema: Object.freeze({
                shape: Object.freeze({ kind: 'json' }),
                says: 'JsonValue representation ({ kind: "object", entries: [{ key, value }] }, { kind: "string", value }, { kind: "number", lexeme: "1" }, { kind: "boolean", value }, { kind: "array", items }, { kind: "null" })',
              }),
              shape: Object.freeze({
                shape: Object.freeze({ kind: 'json' }),
                optional: true,
                says: 'optional Shape checked at publish time',
              }),
              layout: Object.freeze({
                shape: Object.freeze({ kind: 'json' }),
                optional: true,
                says: 'omit for data categories; { namespace, limits, inspect } for directory categories',
              }),
              judge: Object.freeze({
                shape: Object.freeze({
                  kind: 'function',
                  takes: [Object.freeze({ name: 'body', shape: Object.freeze({ kind: 'json' }) })],
                  gives: Object.freeze({ kind: 'json' }),
                }),
                says: 'receives body as JsonValue ({ kind, entries/value/items }) and returns { ok: true } or { ok: false, rejected: text }',
              }),
              deriveDeclarations: Object.freeze({
                shape: Object.freeze({
                  kind: 'function',
                  takes: [Object.freeze({ name: 'body', shape: Object.freeze({ kind: 'json' }) })],
                  gives: Object.freeze({ kind: 'json' }),
                }),
                says: 'returns { entries: [] }',
              }),
              references: Object.freeze({
                shape: Object.freeze({
                  kind: 'function',
                  takes: [Object.freeze({ name: 'body', shape: Object.freeze({ kind: 'json' }) })],
                  gives: Object.freeze({ kind: 'json' }),
                }),
                says: 'returns []',
              }),
              settings: Object.freeze({
                shape: Object.freeze({
                  kind: 'function',
                  takes: [Object.freeze({ name: 'body', shape: Object.freeze({ kind: 'json' }) })],
                  gives: Object.freeze({ kind: 'json' }),
                }),
                optional: true,
              }),
              summarize: Object.freeze({
                shape: Object.freeze({
                  kind: 'function',
                  takes: [Object.freeze({ name: 'body', shape: Object.freeze({ kind: 'json' }) })],
                  gives: Object.freeze({ kind: 'json' }),
                }),
                optional: true,
              }),
            }),
          }),
          says: 'how a body of this category is read and judged',
        }),
        display: Object.freeze({
          shape: Object.freeze({
            kind: 'object',
            says: 'what a person and an agent see of this category (every field but places is a plain non-empty string, never an object)',
            fields: Object.freeze({
              title: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
              summary: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
              creation: Object.freeze({
                shape: Object.freeze({ kind: 'text' }),
                optional: true,
                says: 'optional plain string hint (NOT an object; omit or write a sentence)',
              }),
              when: Object.freeze({ shape: Object.freeze({ kind: 'text' }), optional: true }),
              trial: Object.freeze({ shape: Object.freeze({ kind: 'text' }), optional: true }),
              authoring: Object.freeze({ shape: Object.freeze({ kind: 'text' }), optional: true }),
              places: Object.freeze({
                shape: Object.freeze({ kind: 'record', value: Object.freeze({ kind: 'text' }) }),
                optional: true,
                says: 'parts of authoring read on their own: help with category <category>/<name>',
              }),
            }),
          }),
          says: 'what a person sees it called, when to use it and how to try one (all fields are strings)',
        }),
        generalCreation: Object.freeze({
          shape: Object.freeze({ kind: 'literal', values: Object.freeze(['closed']) }),
          optional: true,
        }),
        brings: Object.freeze({
          shape: Object.freeze({
            kind: 'literal',
            values: Object.freeze(['source', 'code', 'data']),
          }),
          optional: true,
        }),
        effect: Object.freeze({ shape: Object.freeze({ kind: 'json' }), optional: true }),
        portrait: Object.freeze({ shape: Object.freeze({ kind: 'json' }), optional: true }),
        elsewhere: Object.freeze({
          shape: Object.freeze({ kind: 'json' }),
          optional: true,
          says: '(from revision 3) only when definitions of this category also live where no holding keeps them: { list(tenant) } gives { entries, completeness: "complete" | "partial" }',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then OmneExtensions categories lists it and help of it tells how one is written.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    "a category with two contributions gives no contract, and neither is called; a tenant's category that is not one of its key, or takes the point or namespace of the deployment's, is not there",
  version: 1,
  revision: 3,
  keys: 'public',
  conformance: null,
  summary:
    'The asset categories now registered: each item is the contribution of one category. Read in the scope of the tenant who asks; a category of the deployment is locked.',
  example: [
    '{"point":"assets.categories","key":"note","module":"category.js","export":"category"}',
    'category.js:',
    'export function category() {',
    '  return {',
    '    category: "note",',
    '    point: "note.notes",',
    '    contract: {',
    '      category: "note",',
    '      schema: { kind: "object", entries: [{ key: "type", value: { kind: "string", value: "string" } }] },',
    '      judge: body => (body?.kind === "string" ? { ok: true } : { ok: false, rejected: "a note is a text" }),',
    '      deriveDeclarations: () => ({ entries: [] }),',
    '      references: () => [],',
    '    },',
    '    display: { title: "便签", summary: "A short note of the tenant." },',
    '  }',
    '}',
  ].join('\n'),
})

const UNREAD: HeldReading = Object.freeze({ kind: 'unavailable' })

type Brought = Readonly<{
  point: string
  name: string
  item: HeldItem
  body: JsonValue
  files?: PackageReader
  directory?: string
}>

export type BroughtDefinition = Readonly<{
  name: string
  item: Readonly<Pick<HeldItem, 'asset' | 'version'>>
  body: JsonValue
  files?: PackageReader
  directory?: string
}>

const broughtAs = (brought: Brought, point: string, name: string, item: HeldItem): boolean =>
  brought.point === point &&
  brought.name === name &&
  brought.item.asset === item.asset &&
  brought.item.version === item.version

type Contributed = CategoryContribution & Readonly<{ category: string }>

function contributed(contribution: CategoryContribution, by: Instance): Entry<Contributed> {
  const category = contribution.contract.category
  return {
    point: ASSET_CATEGORIES_POINT,
    key: category,
    id: '',
    scope: deployment,
    rank: 0,
    digest: `${category}@${by.fiber}#${by.generation}`,
    item: Object.freeze({ ...contribution, category }),
    lock: true,
  }
}

const askerScope = (asker: CategoryAsker) =>
  asker === null ? deployment : scopeOfLayer('tenant', asker)

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const BODY_FUNCTIONS = ['judge', 'deriveDeclarations', 'references'] as const

function shapedLayout(layout: unknown): boolean {
  return (
    layout === undefined ||
    (isRecord(layout) &&
      isText(layout['namespace']) &&
      isRecord(layout['limits']) &&
      typeof layout['inspect'] === 'function')
  )
}

function shapedCategory(key: string, item: unknown): CategoryContribution | undefined {
  if (!isRecord(item) || item['category'] !== key) return undefined
  const { contract, display, effect, portrait, generalCreation } = item
  if (!isRecord(contract) || contract['category'] !== key || !shapedLayout(contract['layout']))
    return undefined
  if (BODY_FUNCTIONS.some(name => typeof contract[name] !== 'function')) return undefined
  const optional = [contract['settings'], contract['summarize']]
  if (optional.some(given => given !== undefined && typeof given !== 'function')) return undefined
  if (!isRecord(display) || !isText(display['title']) || !isText(display['summary']))
    return undefined
  if (!(effect === undefined || isRecord(effect))) return undefined
  if (!(portrait === undefined || (isRecord(portrait) && typeof portrait['of'] === 'function')))
    return undefined
  if (!(generalCreation === undefined || generalCreation === 'closed')) return undefined
  try {
    return admitCategory(item as unknown as CategoryContribution)
  } catch {
    return undefined
  }
}

const tenantCategories = new WeakMap<object, CategoryContribution | null>()

function tenantCategory(
  registry: Registry,
  entry: Readonly<{ key: string; item: Contributed }>,
  official: readonly CategoryContribution[],
): CategoryContribution | undefined {
  const known = tenantCategories.get(entry.item)
  const shaped = known === undefined ? shapedCategory(entry.key, entry.item) : (known ?? undefined)
  if (known === undefined) tenantCategories.set(entry.item, shaped ?? null)
  if (shaped === undefined) return undefined
  const space = shaped.contract.layout?.namespace
  const taken = official.some(
    held =>
      held.point === shaped.point ||
      (space !== undefined && held.contract.layout?.namespace === space),
  )
  const declared = standingOf(registry, shaped.point, deployment).kind !== 'undeclared'
  return taken || declared ? undefined : shaped
}

const cachedCategoryReadings = new WeakMap<Registry, Map<string, CategoryReading>>()
const cachedOfficialAssets = new WeakMap<Registry, readonly OfficialAsset[] | 'unavailable'>()

function readingOf(registry: Registry, asker: CategoryAsker): CategoryReading {
  let byAsker = cachedCategoryReadings.get(registry)
  if (byAsker === undefined) {
    byAsker = new Map()
    cachedCategoryReadings.set(registry, byAsker)
  }
  const key = asker === null ? '' : `t:${asker}`
  const hit = byAsker.get(key)
  if (hit !== undefined) return hit
  const read = candidates<Contributed>(registry, ASSET_CATEGORIES_POINT, null, askerScope(asker))
  if (read.kind !== 'read') {
    const failed: CategoryReading = { kind: 'unavailable', detail: read.detail }
    byAsker.set(key, failed)
    return failed
  }
  const official = read.entries.filter(entry => entry.scope.length === 0).map(each => each.item)
  const tenants = read.entries
    .filter(entry => entry.scope.length > 0)
    .flatMap(entry => tenantCategory(registry, entry, official) ?? [])
  const succeeded: CategoryReading = { kind: 'read', contributions: [...official, ...tenants] }
  byAsker.set(key, succeeded)
  return succeeded
}

function tenantCategoryNames(registry: Registry): ReadonlySet<string> {
  return new Set(
    registry.placed.flatMap(placed =>
      placed.point === ASSET_CATEGORIES_POINT &&
      placed.scope[0] === 'tenant' &&
      typeof placed.scope[1] === 'string'
        ? [placed.scope[1]]
        : [],
    ),
  )
}

function tenantPointEntry(
  listing: ReturnType<CategoryView['list']>[number],
  scope: Scope,
): Entry<Contract> {
  const contract = {
    ...heldPoint({
      name: listing.point,
      key: `the name of a ${listing.category}`,
      summary: listing.display.summary,
    }),
    title: listing.display.title,
  }
  return declare(contract, scope)
}

function wantedTenantPoints(
  registry: Registry,
  view: CategoryView,
  declared: ReadonlyMap<string, unknown>,
): Map<string, Entry<Contract>> {
  const officialPoints = new Set(view.list(null).map(each => each.point))
  const wanted = new Map<string, Entry<Contract>>()
  for (const tenant of tenantCategoryNames(registry)) {
    const scope = scopeOfLayer('tenant', tenant)
    for (const listing of view.list(tenant)) {
      const spot = JSON.stringify([tenant, listing.point])
      const owned =
        !officialPoints.has(listing.point) &&
        (declared.has(spot) || standingOf(registry, listing.point, scope).kind === 'undeclared')
      if (owned) wanted.set(spot, tenantPointEntry(listing, scope))
    }
  }
  return wanted
}

function syncTenantPoints(
  tree: DynamisService,
  view: CategoryView,
  declared: Map<string, Readonly<{ digest: string; take: () => unknown }>>,
): void {
  const wanted = wantedTenantPoints(tree.registry(), view, declared)
  for (const [spot, held] of declared) {
    if (wanted.get(spot)?.digest === held.digest) continue
    held.take()
    declared.delete(spot)
  }
  for (const [spot, entry] of wanted)
    if (!declared.has(spot)) declared.set(spot, { digest: entry.digest, take: tree.put([entry]) })
}

/** @owner packages/assets/assets-cordis-contract */
export class AssetCategoriesService extends Service {
  static readonly provide = assetCategoriesKey
  readonly view: CategoryView
  /** What one tenant sees under one name on the point of a category; unavailable when the category gives no point. */
  readonly held: (
    capability: Readonly<{ category: string; name: string }>,
    tenant: string,
  ) => HeldReading
  protected readonly tree: DynamisService
  protected readonly brought = new Set<Brought>()
  constructor(ctx: Context) {
    super(ctx, AssetCategoriesService.provide)
    const tree = ctx.get(dynamisKey) as DynamisService
    tree.put([declare(assetCategoriesContract)])
    this.tree = tree
    const view = categoryViewOf(asker => readingOf(tree.registry(), asker))
    this.view = view
    const tenantPoints = new Map<string, Readonly<{ digest: string; take: () => unknown }>>()
    const sync = () => syncTenantPoints(tree, view, tenantPoints)
    sync()
    ctx.on('dynamis-cordis/changed', sync)
    this.held = ({ category, name }, tenant) => {
      const listing = view.describe(category, tenant)
      if (listing === undefined || !('point' in listing)) return UNREAD
      const asker = scopeOfLayer('tenant', tenant)
      const read = candidates<HeldItem>(tree.registry(), listing.point, name, asker)
      return read.kind === 'read' ? { kind: 'read', entries: read.entries } : UNREAD
    }
  }

  /** A category and its point go on the tree together, for the whole deployment and locked, put as the one who contributes, for as long as its scope lives. */
  contribute(category: Omit<CategoryContribution, 'point'>, point: HeldPoint): void {
    const admitted = admitCategory({ ...category, point: point.name })
    // Read from `this`, not captured: Cordis gives the caller its own view, so the items are put as the caller.
    const { tree } = this
    this.ctx.effect(
      () =>
        tree.put(by => [
          contributed(admitted, by),
          declare({ ...point, title: admitted.display.title }),
        ]),
      'assetCategories.contribute',
    )
  }

  /** Keeps what one tenant holds on the points of the categories, at the scope of that tenant, put as the caller. */
  holdingsOf(
    tenant: string,
    skipped: (holding: HeldHolding) => void,
  ): (holdings: readonly HeldHolding[]) => void {
    const { tree, view } = this
    return createHeldSync({
      put: entry => tree.put([entry]),
      pointOf(category) {
        const listing = view.describe(category, tenant)
        return listing !== undefined && 'point' in listing ? listing.point : undefined
      },
      scope: scopeOfLayer('tenant', tenant),
      skipped,
    })
  }

  /** The definitions the deployment brings, on the point of their category, with their bodies. */
  bring(point: string, held: readonly BroughtDefinition[]): void {
    const { tree, brought } = this
    const scope = scopeOfLayer('official')
    const kept: Brought[] = held.map(({ item: { asset, version }, ...each }) => ({
      point,
      ...each,
      item: { asset, version, disabled: false, immutable: false, replaceLocked: false },
    }))
    const entries = kept.map(({ name, item }) => heldEntry(point, name, scope, item))
    this.ctx.effect(() => {
      for (const each of kept) brought.add(each)
      const remove = tree.put(entries)
      return () => {
        remove()
        for (const each of kept) brought.delete(each)
      }
    }, 'assetCategories.bring')
  }

  official(): readonly OfficialAsset[] | 'unavailable' {
    const registry = this.tree.registry()
    const cached = cachedOfficialAssets.get(registry)
    if (cached !== undefined) return cached
    const found: OfficialAsset[] = []
    for (const { category, point } of this.view.list(null)) {
      const read = candidates<HeldItem>(registry, point, null, scopeOfLayer('official'))
      if (read.kind !== 'read') {
        cachedOfficialAssets.set(registry, 'unavailable')
        return 'unavailable'
      }
      const entries = [...read.entries].sort((left, right) => (left.key < right.key ? -1 : 1))
      for (const { key, item } of entries) {
        const hit = [...this.brought].find(each => broughtAs(each, point, key, item))
        const capability = capabilityId(category, key)
        if (hit === undefined || !capability.ok) continue
        const known = found.some(
          each => each.capability.name === key && each.capability.category === category,
        )
        if (known) continue
        const { body, files, directory } = hit
        found.push({
          capability: capability.id,
          asset: item.asset,
          version: item.version,
          body,
          ...(files !== undefined && { files }),
          ...(directory !== undefined && { directory }),
        })
      }
    }
    const frozen = Object.freeze(found)
    cachedOfficialAssets.set(registry, frozen)
    return frozen
  }
}

/** @owner packages/assets/assets-cordis-contract */
export class AssetPublishingService extends Service implements TenantPublishing<unknown> {
  static readonly provide = assetPublishingKey
  private readonly publishing: TenantPublishing<unknown>
  constructor(ctx: Context, publishing: TenantPublishing<unknown>) {
    super(ctx, AssetPublishingService.provide)
    this.publishing = publishing
  }

  publish(request: TenantPublishRequest<unknown>): Promise<TenantPublishOutcome> {
    return this.publishing.publish(request)
  }

  check(request: TenantCheckRequest<unknown>): Promise<TenantCheckOutcome> {
    return this.publishing.check(request)
  }
}

/** @owner packages/assets/assets-cordis-contract */
export class AssetManagementService extends Service {
  static readonly provide = assetManagementKey
  readonly management: TenantManagement<unknown>
  constructor(ctx: Context, management: TenantManagement<unknown>) {
    super(ctx, AssetManagementService.provide)
    this.management = management
  }
}

export type AssetChangeListener = Readonly<{ changed(): void; closed(): void }>
export type AssetChanges = Readonly<{
  subscribe(tenant: string, listener: AssetChangeListener): () => void
}>

/** @owner packages/assets/assets-cordis-contract */
export class AssetChangesService extends Service implements AssetChanges {
  static readonly provide = assetChangesKey
  private readonly changes: AssetChanges
  constructor(ctx: Context, changes: AssetChanges) {
    super(ctx, AssetChangesService.provide)
    this.changes = changes
  }

  subscribe(tenant: string, listener: AssetChangeListener): () => void {
    return this.changes.subscribe(tenant, listener)
  }
}

export const INDEPENDENT_SETTINGS_POINT = 'settings.independent'

const INDEPENDENT_EXAMPLE = JSON.stringify({
  point: INDEPENDENT_SETTINGS_POINT,
  key: '["plugin:notes","display"]',
  data: {
    providerId: 'plugin:notes',
    definitionId: 'display',
    version: '1',
    groups: [
      { id: 'display', parentId: null, title: '便签', description: '便签怎样显示。', order: 0 },
    ],
    items: [
      {
        id: 'compact',
        groupId: 'display',
        category: 'preference',
        presentation: {
          title: '紧凑显示',
          description: '便签少占几行。',
          impact: '下一次读起照新值显示。',
          clear: '回到默认：不紧凑。',
          adoption: 'next-read',
        },
        valueSchema: { type: 'boolean' },
        default: { kind: 'value', value: false },
        merge: 'override',
        sensitivity: 'ordinary',
      },
    ],
  },
})

const independentContract: Contract = Object.freeze({
  name: INDEPENDENT_SETTINGS_POINT,
  title: '独立设置',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the provider and the definition, as a JSON pair',
  gives: 'nothing: the item is a declaration of settings, without governance or secret items',
  item: Object.freeze({
    kind: 'data',
    fields: Object.freeze({ providerId: 'string', definitionId: 'string', items: 'array' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one set of settings that belongs to no asset',
      fields: Object.freeze({
        providerId: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'who owns them; a plugin writes plugin:<its name>',
        }),
        definitionId: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
        version: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'raised when the items change',
        }),
        groups: Object.freeze({
          shape: Object.freeze({ kind: 'array', item: Object.freeze({ kind: 'json' }) }),
          optional: true,
          says: 'how the items are grouped for a person',
        }),
        items: Object.freeze({
          shape: Object.freeze({ kind: 'array', item: Object.freeze({ kind: 'json' }) }),
          says: 'the items a person may set, each with its kind and default',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then call OmneExtensions settings with category "independent" and name "<providerId>/<definitionId>" to list these items, and configure to write one.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    "a key with two declarations is not opened for the tenant; the other keys are. A tenant's declaration that is not one, is under another key, carries a governance or secret item, or names a provider other than the one that put it (a plugin is plugin:<its name>) is not opened",
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary:
    'The settings a domain brings outside any asset. Read in the scope of the tenant whose settings are opened; a declaration of the deployment is locked.',
  example: INDEPENDENT_EXAMPLE,
})

const tenantDeclarations = new WeakMap<object, SettingDefinitions | null>()

function tenantDeclaration(
  entry: Readonly<{ key: string; item: SettingDefinitions }>,
): SettingDefinitions | undefined {
  const known = tenantDeclarations.get(entry.item)
  if (known !== undefined) return known ?? undefined
  let checked: SettingDefinitions | null
  try {
    checked = independentDefinition(entry.item)
  } catch {
    checked = null
  }
  const taken = checked !== null && settingsKeyOf(checked) === entry.key ? checked : null
  tenantDeclarations.set(entry.item, taken)
  return taken ?? undefined
}

type SettingsRegistry = Pick<
  ReturnType<typeof createSettingsRegistry>,
  'registerContribution' | 'releaseContribution'
>

/** @owner packages/assets/assets-cordis-contract */
export class IndependentSettingsService extends Service {
  static readonly provide = independentSettingsKey
  readonly view: IndependentSettingsView
  protected readonly tree: DynamisService
  protected readonly registry: SettingsRegistry
  constructor(
    ctx: Context,
    registry: SettingsRegistry,
    scopeOf: (tenant: string) => Scope,
    mayProvide?: (providerId: string, fibers: readonly string[]) => boolean,
  ) {
    super(ctx, IndependentSettingsService.provide)
    const tree = ctx.get(dynamisKey) as DynamisService
    tree.put([declare(independentContract)])
    this.tree = tree
    this.registry = registry
    this.view = Object.freeze({
      list(tenant: string) {
        const read = list<SettingDefinitions>(
          tree.registry(),
          INDEPENDENT_SETTINGS_POINT,
          null,
          scopeOf(tenant),
        )
        if (read.kind !== 'read') return []
        return onePerKey(
          read.items.flatMap(({ entry, holders }) => {
            if (entry.scope.length === 0) return entry.item
            const taken = tenantDeclaration(entry)
            const fibers = holders.map(holder => holder.fiber)
            return taken !== undefined && (mayProvide?.(taken.providerId, fibers) ?? true)
              ? taken
              : []
          }),
        )
      },
    })
  }

  contribute(definition: SettingDefinitions): void {
    const checked = independentDefinition(definition)
    const { tree, registry } = this
    this.ctx.effect(() => {
      const registered = registry.registerContribution(checked)
      if (registered.kind !== 'registered' && registered.kind !== 'conflict')
        throw new Error(
          `independent settings ${settingsKeyOf(checked)} not registered: ${registered.kind}`,
        )
      const key = settingsKeyOf(checked)
      const off = tree.put(by => [
        {
          point: INDEPENDENT_SETTINGS_POINT,
          key,
          id: '',
          scope: deployment,
          rank: 0,
          digest: `${key}@${by.fiber}#${by.generation}`,
          item: checked,
          lock: true,
        },
      ])
      return () => {
        off()
        if (registered.kind === 'registered')
          registry.releaseContribution(registered.registrationId)
      }
    }, 'independentSettings.contribute')
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    assetCategories: AssetCategoriesService
    assetPublishing: AssetPublishingService
    assetManagement: AssetManagementService
    assetChanges: AssetChangesService
    independentSettings: IndependentSettingsService
  }
}

export function independentSettingsPlugin(
  name: string,
  definition: SettingDefinitions,
): Plugin.Object {
  return {
    name,
    inject: [independentSettingsKey],
    apply(ctx: Context) {
      ctx.independentSettings.contribute(definition)
    },
  }
}

export const assetCategoriesPlugin: Plugin.Object = {
  name: 'asset-categories',
  inject: [dynamisKey],
  apply(ctx: Context) {
    new AssetCategoryContributionsService(ctx, new AssetCategoriesService(ctx))
  },
}

/** Brings official definitions once the categories are there; the row that plugs it does not wait for them. */
export function broughtDefinitionsPlugin(
  name: string,
  point: string,
  held: readonly BroughtDefinition[],
): Plugin.Object {
  return {
    name,
    inject: [assetCategoriesKey],
    apply(ctx: Context) {
      ctx.assetCategories.bring(point, held)
    },
  }
}

export function categoryContributionPlugin(
  name: string,
  category: Omit<CategoryContribution, 'point'>,
  point: HeldPoint,
): Plugin.Object {
  return {
    name,
    inject: [assetCategoriesKey],
    apply(ctx: Context) {
      ctx.assetCategories.contribute(category, point)
    },
  }
}

export { AssetCategoryContributionsService, HeldAssetReadsService } from './external.ts'
