import { z } from 'zod'
import type { TenantId } from '@omne-harness/legal-identity'
import type { AssetTarget, SettingsChange, SettingsTarget } from './commands.ts'
import { valueValidator } from './definition.ts'
import { evaluateSettings, type SettingResolution } from './evaluation.ts'
import {
  compareRows,
  everyPage,
  independentPageKey,
  readRowCursor,
  rowCursorOf,
  type PageRead,
  type SettingsRowKey,
} from './pages.ts'
import type {
  SettingsFailure,
  SettingsPageKey,
  SettingsPageRequest,
  SettingsReadPort,
  SettingsTargetView,
  SettingsUnsettledReason,
  SettingsUnsettledView,
} from './ports.ts'
import type { SettingsPreparedCommitResult } from './preparation.ts'
import { SettingsIdSchema, type SettingItem, type SettingPresence } from './schema.ts'
import type {
  Editable,
  OrdinaryFacts,
  PermissionItemView,
  Presence,
  SettingJson,
  SettingOwner,
  SettingView,
} from './setting-view.ts'

export type TenantSettingsAssetQuery = Readonly<{ category?: string; name: string }>
export type TenantSettingsAssetRef = Readonly<{ category: string; name: string }>
export type SettingOwnerQuery =
  | Readonly<{ kind: 'asset'; category?: string; name: string }>
  | Readonly<{ kind: 'independent'; providerId: string; definitionId: string }>
export type SettingListScope =
  | Readonly<{ kind: 'asset'; asset?: TenantSettingsAssetQuery; category?: string }>
  | Readonly<{ kind: 'independent' }>
export type TenantSettingsAction = 'list' | 'describe' | 'set' | 'clear'

const ReleaseTargetSchema = z.string().min(1).max(2048)
export const SettingInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('ordinary'), value: z.json() }),
  z.strictObject({
    kind: z.literal('permission'),
    pick: SettingsIdSchema,
    target: ReleaseTargetSchema.exactOptional(),
  }),
  z.strictObject({ kind: z.literal('secret'), secret: z.string() }),
])
export type SettingInput = z.infer<typeof SettingInputSchema>

export type ReadRefusal =
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'not-visible' }>
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{ kind: 'unavailable' }>
export type WriteOutcome =
  | Readonly<{ kind: 'written'; revision: string }>
  | Readonly<{ kind: 'no-change' }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'not-visible' }>
  | Readonly<{ kind: 'invalid' }>
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{
      kind: 'not-writable'
      reason: 'locked' | 'out-of-bound' | 'prohibited-above' | 'not-a-source'
    }>
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'unknown' }>

export type TenantSettingsListInput<P> = Readonly<{
  principal: P
  tenant: TenantId
  scope: SettingListScope
  after: string | null
  limit: number
}>
export type TenantSettingsItemInput<P> = Readonly<{
  principal: P
  tenant: TenantId
  owner: SettingOwnerQuery
  item: string
}>
export type TenantSettingsWriteInput<P> = TenantSettingsItemInput<P> &
  Readonly<{
    operation: string
    expectedRevision: string
  }>

export type SettingsRange = Readonly<{ page: SettingsPageRequest; next: SettingsPageKey | null }>
type PageInput<P> = Readonly<{
  principal: P
  tenant: TenantId
  page: SettingsPageRequest
  withoutPermissions?: true
}>
export type TenantSettingsPage = (Readonly<{ kind: 'page' }> & PageRead<SettingView>) | ReadRefusal

export interface TenantSettings<P> {
  list(input: TenantSettingsListInput<P>): Promise<
    | Readonly<{
        kind: 'listed'
        items: readonly SettingView[]
        next: string | null
        completeness: 'complete' | 'partial'
        captured?: SettingsRange
      }>
    | ReadRefusal
  >
  describe(
    input: TenantSettingsItemInput<P>,
  ): Promise<Readonly<{ kind: 'described'; item: SettingView }> | ReadRefusal>
  set(input: TenantSettingsWriteInput<P> & Readonly<{ value: SettingInput }>): Promise<WriteOutcome>
  clear(input: TenantSettingsWriteInput<P> & Readonly<{ target?: string }>): Promise<WriteOutcome>
}

export interface TenantSettingsFace<P> extends TenantSettings<P> {
  page(input: PageInput<P>): Promise<TenantSettingsPage>
}

export interface TenantSettingsPrincipals<P> {
  admit(
    input: Readonly<{ principal: P; tenant: TenantId; action: TenantSettingsAction }>,
  ): Promise<'allowed' | 'denied' | 'unavailable'>
}
export type TenantSettingsCatalog = SettingsReadPort<TenantId> &
  Readonly<{
    /** The target of the one holding the tenant holds for this asset, when its version declares settings; throws when it cannot be read. */
    heldTarget(tenant: TenantId, asset: TenantSettingsAssetRef): Promise<AssetTarget | undefined>
  }>
export interface TenantSettingsPermissions {
  declared(input: Readonly<{ view: SettingsTargetView; itemId: string }>): boolean
  view(
    input: Readonly<{ tenant: TenantId; view: SettingsTargetView; itemId: string }>,
  ): Promise<PermissionItemView | 'unavailable'>
  unsettled(
    input: Readonly<{ view: SettingsTargetView; itemId: string }>,
  ): PermissionItemView | undefined
  compose(
    input: Readonly<{ view: SettingsTargetView; itemId: string; pick: string; target?: string }>,
  ): Readonly<{ kind: 'value'; value: SettingJson }> | Readonly<{ kind: 'invalid' }>
  cleared(
    input: Readonly<{ view: SettingsTargetView; itemId: string; target?: string }>,
  ):
    | Readonly<{ kind: 'clear' }>
    | Readonly<{ kind: 'value'; value: SettingJson }>
    | Readonly<{ kind: 'invalid' }>
  judge(
    input: Readonly<{ tenant: TenantId; view: SettingsTargetView; itemId: string; pick: string }>,
  ): Promise<'within' | 'out-of-bound' | 'unavailable'>
}
export type TenantSettingsWriteResult =
  | SettingsPreparedCommitResult
  | Readonly<{ kind: 'refused'; outcome: WriteOutcome }>
export interface TenantSettingsWriter {
  write(
    input: Readonly<{
      tenant: TenantId
      command: SettingsChange
      beforeWrite(): Promise<WriteOutcome | null>
    }>,
  ): Promise<TenantSettingsWriteResult>
}
export type TenantSettingsPorts<P> = Readonly<{
  deploymentRef: string
  principals: TenantSettingsPrincipals<P>
  catalog: TenantSettingsCatalog
  permissions: TenantSettingsPermissions
  writer: TenantSettingsWriter
  /** Brings what is stored for an unsettled target onto its declaration of now, because a person asked. What no earlier declaration vouches for is given up, but for the gates: a gate means the same under each. */
  settle(input: Readonly<{ tenant: TenantId; target: SettingsTarget }>): Promise<void>
}>

const LIST_LIMIT = 100
const REVISION = /^(0|[1-9][0-9]{0,14})$/
const PAGE_TARGETS = 100

type Entry = Readonly<{
  owner: SettingOwner
  at: SettingsPageKey
  view: SettingsTargetView
  item: SettingItem
  resolution: SettingResolution
  unsettled?: SettingsUnsettledReason
}>
type Located = Readonly<{ kind: 'found'; entry: Entry }> | ReadRefusal

function sameAsset(ref: TenantSettingsAssetRef, query: TenantSettingsAssetQuery): boolean {
  return (
    ref.name === query.name && (query.category === undefined || ref.category === query.category)
  )
}
function sameOwner(owner: SettingOwner, query: SettingOwnerQuery): boolean {
  switch (query.kind) {
    case 'asset':
      return owner.kind === 'asset' && sameAsset(owner, query)
    case 'independent':
      return (
        owner.kind === 'independent' &&
        owner.providerId === query.providerId &&
        owner.definitionId === query.definitionId
      )
  }
}
function inScope(owner: SettingOwner, scope: SettingListScope): boolean {
  if (scope.kind !== 'asset') return true
  const { asset, category } = scope
  if (asset !== undefined && !sameOwner(owner, { kind: 'asset', ...asset })) return false
  return category === undefined || (owner.kind === 'asset' && owner.category === category)
}
function revisionOf(view: SettingsTargetView): string {
  return String(view.state.revision)
}
function presence(value: SettingPresence): Presence {
  return value.kind === 'absent' ? { kind: 'unset' } : { kind: 'set', value: value.value }
}
function tenantSourceOf(view: SettingsTargetView) {
  const sources = view.sources.filter(source => source.scope.kind === 'tenant')
  return sources.length === 1 ? sources[0] : undefined
}
function layerOf(view: SettingsTargetView, sourceId: string | null) {
  if (sourceId === null) return null
  if (sourceId === 'default') return 'default' as const
  const kind = view.sources.find(source => source.sourceId === sourceId)?.scope.kind
  return kind === 'tenant' || kind === 'organization' ? kind : null
}
function writable(view: SettingsTargetView, action: 'set' | 'clear') {
  const source = tenantSourceOf(view)
  if (source === undefined) return undefined
  const grant = view.grants.find(value => value.sourceId === source.sourceId)
  return grant?.actions.includes(action) === true ? source.sourceId : undefined
}
export const ADOPTION_TEXT: Readonly<Record<SettingItem['presentation']['adoption'], string>> = {
  'next-read': '下一次读到这一项时起生效。',
  'next-boundary': '到这份资产声明的下一个使用边界时起生效。',
  reload: '资产重新加载之后生效。',
  creation: '对改动之后新建的生效。',
}

function outcomeOf(result: TenantSettingsWriteResult): WriteOutcome {
  switch (result.kind) {
    case 'refused':
      return result.outcome
    case 'committed':
      return result.changed
        ? { kind: 'written', revision: String(result.revision) }
        : { kind: 'no-change' }
    case 'unknown':
      return { kind: 'unknown' }
    case 'aborted':
      return abortedOutcome(result.reason)
    case 'rejected':
      return rejectedOutcome(result.reason)
  }
}
function abortedOutcome(
  reason: Extract<SettingsPreparedCommitResult, { kind: 'aborted' }>['reason'],
): WriteOutcome {
  switch (reason) {
    case 'forbidden':
      return { kind: 'denied' }
    case 'revision_conflict':
    case 'definition_changed':
      return { kind: 'conflict' }
    case 'locked':
      return { kind: 'not-writable', reason: 'locked' }
    case 'incompatible':
      return { kind: 'invalid' }
    case 'cancelled':
    case 'sealed':
      return { kind: 'unavailable' }
  }
}
const REJECTED_OUTCOME: Readonly<Record<SettingsFailure['reason'], WriteOutcome>> = {
  invalid_input: { kind: 'invalid' },
  limit_exceeded: { kind: 'invalid' },
  incompatible: { kind: 'invalid' },
  forbidden: { kind: 'denied' },
  revision_conflict: { kind: 'conflict' },
  definition_changed: { kind: 'conflict' },
  operation_conflict: { kind: 'conflict' },
  locked: { kind: 'not-writable', reason: 'locked' },
  unsupported: { kind: 'not-writable', reason: 'not-a-source' },
  unavailable: { kind: 'unavailable' },
  basis_changed: { kind: 'unavailable' },
  closing: { kind: 'unavailable' },
}
function rejectedOutcome(reason: SettingsFailure['reason']): WriteOutcome {
  return REJECTED_OUTCOME[reason]
}

type ViewHead = Pick<SettingView, 'owner' | 'item' | 'revision'>
type ViewDeclaration = SettingView['declaration']
function ownValueOf(view: SettingsTargetView, itemId: string): SettingPresence | undefined {
  const source = tenantSourceOf(view)
  if (source === undefined) return undefined
  return view.state.sources
    .find(candidate => candidate.id === source.sourceId)
    ?.values.find(value => value.itemId === itemId)?.value
}

const isPermission = (item: SettingItem): boolean => item.category === 'governance'

/** The source a change of this item goes to: an item given up is cleared, never set. */
const sourceFor = ({ view, item }: Entry, action: 'set' | 'clear') =>
  action === 'set' && item.presentation.retired !== undefined ? undefined : writable(view, action)

function editableOf(view: SettingsTargetView, resolution: SettingResolution): Editable {
  if (writable(view, 'set') === undefined) return { kind: 'no', reason: 'not-a-source' }
  const lockedOutside =
    resolution.lockedBy !== null && resolution.lockedBy !== tenantSourceOf(view)?.sourceId
  return lockedOutside ? { kind: 'no', reason: 'locked' } : { kind: 'yes' }
}

function ordinaryFactsOf(entry: Entry): OrdinaryFacts {
  const { view, item, resolution } = entry
  const own = ownValueOf(view, item.id)
  const lockedBy = layerOf(view, resolution.lockedBy)
  return {
    kind: 'ordinary',
    valueSchema: item.valueSchema,
    default: presence(item.default),
    own: own === undefined ? { kind: 'unset' } : presence(own),
    effective: {
      value: presence(resolution.value),
      source: layerOf(view, resolution.source),
    },
    lockedBy: lockedBy === 'organization' ? 'organization' : null,
    editable:
      item.presentation.retired === undefined
        ? editableOf(view, resolution)
        : { kind: 'no', reason: 'not-a-source' },
    ...presentationOf(item.presentation),
  }
}

function presentationOf(presentation: SettingItem['presentation']) {
  const { enumLabels, unit, byPerson, retired, impact } = presentation
  const experiment = presentation.experiment && { ...presentation.experiment, impact }
  return {
    ...(byPerson === undefined ? {} : { byPerson }),
    ...(retired === undefined ? {} : { retired }),
    ...(experiment === undefined ? {} : { experiment }),
    ...(enumLabels === undefined ? {} : { enumLabels: enumLabels.map(label => ({ ...label })) }),
    ...(unit === undefined ? {} : { unit }),
  }
}

type Parsed = Readonly<{
  kind: 'parsed'
  operation: string
  item: string
  value: SettingInput | null
  target?: string
}>
function parseWrite(
  input: TenantSettingsWriteInput<unknown> & Readonly<{ target?: string }>,
  value: SettingInput | null,
): Parsed | Extract<WriteOutcome, { kind: 'invalid' }> {
  const operation = SettingsIdSchema.safeParse(input.operation)
  const item = SettingsIdSchema.safeParse(input.item)
  if (!operation.success || !item.success || !REVISION.test(input.expectedRevision))
    return { kind: 'invalid' }
  const parsedValue = value === null ? null : SettingInputSchema.safeParse(value)
  if (parsedValue !== null && !parsedValue.success) return { kind: 'invalid' }
  const target = input.target === undefined ? null : ReleaseTargetSchema.safeParse(input.target)
  if (target !== null && !target.success) return { kind: 'invalid' }
  return {
    kind: 'parsed',
    operation: operation.data,
    item: item.data,
    value: parsedValue === null ? null : parsedValue.data,
    ...(target === null ? {} : { target: target.data }),
  }
}

type CapturedView = SettingsTargetView | SettingsUnsettledView
function ownerOf({ target, asset }: CapturedView): SettingOwner | undefined {
  switch (target.kind) {
    case 'asset':
      return asset === undefined
        ? undefined
        : { kind: 'asset', category: asset.category, name: asset.name }
    case 'independent':
      return {
        kind: 'independent',
        providerId: target.providerId,
        definitionId: target.definitionId,
      }
  }
}

const placeOf = ({ target, asset }: CapturedView): SettingsPageKey =>
  target.kind === 'independent' ? independentPageKey(target) : [asset!.category, asset!.name]

type Owned = Readonly<{ owner: SettingOwner; view: CapturedView }>

/** Every view with its owner; undefined when an asset target came without the name of its asset: a list that left it out would pass for whole. */
function ownedViews(views: readonly CapturedView[]): readonly Owned[] | undefined {
  const owned: Owned[] = []
  for (const view of views) {
    const owner = ownerOf(view)
    if (owner === undefined) return undefined
    owned.push({ owner, view })
  }
  return owned
}

/** An item given up is told of only to whom it matters: a tenant that had set it. */
const isTold = (view: SettingsTargetView, item: SettingItem): boolean =>
  item.presentation.retired === undefined || ownValueOf(view, item.id)?.kind === 'value'

type At = Pick<Entry, 'owner' | 'at'>

function unsettledEntries(of: At, captured: SettingsUnsettledView): Entry[] {
  const { unsettled, state: _none, ...rest } = captured
  const view: SettingsTargetView = { ...rest, state: unsettled.stored }
  return view.definition.items
    .filter(item => isTold(view, item))
    .map(item => ({
      ...of,
      view,
      item,
      resolution: {
        itemId: item.id,
        value: { kind: 'absent' },
        source: null,
        lockedBy: null,
        suppressed: [],
      },
      unsettled: unsettled.reason,
    }))
}

function settledEntries(of: At, view: SettingsTargetView): Entry[] | undefined {
  const evaluated = evaluateSettings({ definition: view.definition, sources: view.state.sources })
  if (evaluated.kind !== 'complete') return undefined
  const found: Entry[] = []
  for (const item of view.definition.items) {
    const resolution = evaluated.entries.find(value => value.itemId === item.id)
    if (resolution === undefined) return undefined
    if (isTold(view, item)) found.push({ ...of, view, item, resolution })
  }
  return found
}

function entriesOf(owned: readonly Owned[]): Entry[] | undefined {
  const found: Entry[] = []
  for (const { owner, view } of owned) {
    const of = { owner, at: placeOf(view) }
    const entries = view.state === undefined ? unsettledEntries(of, view) : settledEntries(of, view)
    if (entries === undefined) return undefined
    found.push(...entries)
  }
  return found.sort((a, b) => compareRows(rowOf(a), rowOf(b)))
}
const rowOf = ({ at, item }: Entry) => ({ target: at, item: item.id })

function itemsSetIn({ state, definition }: SettingsTargetView): string {
  const calledOf = (id: string) =>
    definition.items.find(item => item.id === id)?.presentation.title ?? id
  const set = new Set(
    state.sources.flatMap(({ values }) => values.map(({ itemId }) => calledOf(itemId))),
  )
  return set.size === 0 ? '' : `（${[...set].join('、')}）`
}

function saidOf(reason: SettingsUnsettledReason, view: SettingsTargetView) {
  const isOfAsset = view.target.kind === 'asset'
  if (reason === 'definition_changed') {
    const changed = isOfAsset ? '这份资产换过内容' : '这组设置更新过'
    return {
      reason: `${changed}，按以前那一版设过的值${itemsSetIn(view)}还没有接到现在这一版上，所以它的设置现在都不生效。`,
      now: '系统会把还对得上的接过来，通常几秒就好。一直这样，就清除这一项：对得上的别的项留下，对不上的回到缺省，再重新设。',
    }
  }
  return {
    reason: `设过的值${itemsSetIn(view)}和现在这一版要求的样子对不上，所以这里的设置现在都不生效。`,
    now: isOfAsset
      ? '把这份资产换一版再发布，系统会重新接一次；还不行，就移除它再重新添加。'
      : '请管理这台服务的人看服务日志。',
  }
}

/** A permission row is presented by its permission: the title and purpose are the permission's. */
function permissionRow(
  head: ViewHead,
  declaration: ViewDeclaration,
  permission: PermissionItemView,
): SettingView {
  const { title, purpose, appliesAt, ...rest } = permission
  return {
    ...head,
    declaration: { ...declaration, title, purpose, appliesAt },
    kind: 'permission',
    ...rest,
  }
}

type Planned =
  | Readonly<{ kind: 'invalid' }>
  | Readonly<{ kind: 'planned'; action: SettingsChange['action']; pick: string | null }>
function plan(
  permissions: TenantSettingsPermissions,
  entry: Entry,
  { value, target: aimed }: Parsed,
): Planned {
  const target = { view: entry.view, itemId: entry.item.id }
  const permission = isPermission(entry.item)
  if (aimed !== undefined && !permission) return { kind: 'invalid' }
  if (value === null) {
    if (!permission) return { kind: 'planned', action: { kind: 'clear' }, pick: null }
    const cleared = permissions.cleared({
      ...target,
      ...(aimed === undefined ? {} : { target: aimed }),
    })
    if (cleared.kind === 'invalid') return cleared
    return {
      kind: 'planned',
      action: cleared.kind === 'clear' ? cleared : { kind: 'set', value: cleared.value },
      pick: null,
    }
  }
  if (permission) {
    if (value.kind !== 'permission') return { kind: 'invalid' }
    const { pick, target: aimedPick } = value
    const composed = permissions.compose({
      ...target,
      pick,
      ...(aimedPick === undefined ? {} : { target: aimedPick }),
    })
    return composed.kind === 'invalid'
      ? composed
      : { kind: 'planned', action: { kind: 'set', value: composed.value }, pick: value.pick }
  }
  if (value.kind !== 'ordinary') return { kind: 'invalid' }
  const validate = valueValidator(entry.item)
  if (validate === undefined || !validate(value.value)) return { kind: 'invalid' }
  return { kind: 'planned', action: { kind: 'set', value: value.value }, pick: null }
}

/** A page of a list begins with the target of the row before it, for that one may have more rows. */
function pageFrom(scope: SettingListScope, from: SettingsRowKey | null): SettingsPageRequest {
  return {
    kind: scope.kind,
    ...(scope.kind === 'asset' && scope.category !== undefined
      ? { categories: [scope.category] }
      : {}),
    after: from?.target ?? null,
    ...(from !== null && from.item !== null ? { inclusive: true as const } : {}),
    limit: PAGE_TARGETS,
  }
}

type CatalogPorts = Pick<TenantSettingsPorts<unknown>, 'catalog' | 'deploymentRef'>

async function basisOf(
  ports: CatalogPorts,
  tenant: TenantId,
  asked: Readonly<{ targets: readonly SettingsTarget[]; page?: SettingsPageRequest }>,
) {
  try {
    const basis = await ports.catalog.read(tenant, {
      deploymentRef: ports.deploymentRef,
      mode: 'management',
      selectionRef: null,
      ...asked,
    })
    return 'kind' in basis ? undefined : basis
  } catch {
    return undefined
  }
}

async function pageEntries(
  ports: CatalogPorts,
  tenant: TenantId,
  page: SettingsPageRequest,
): Promise<PageRead<Entry> | undefined> {
  const basis = await basisOf(ports, tenant, { targets: [], page })
  if (basis === undefined) return undefined
  const owned = ownedViews(basis.views.filter(view => view.target.kind === page.kind))
  const items = owned === undefined ? undefined : entriesOf(owned)
  if (items === undefined) return undefined
  const { next = null, extent } = basis.page ?? {}
  return { items, next, extent, completeness: basis.completeness }
}

async function kindEntries(ports: CatalogPorts, tenant: TenantId, kind: SettingsTarget['kind']) {
  const whole = await everyPage(after =>
    pageEntries(ports, tenant, { kind, after, limit: PAGE_TARGETS }),
  )
  return whole && { entries: whole.items, completeness: whole.completeness }
}

async function assetEntries(ports: CatalogPorts, tenant: TenantId, asset: TenantSettingsAssetRef) {
  let target: AssetTarget | undefined
  try {
    target = await ports.catalog.heldTarget(tenant, asset)
  } catch {
    return undefined
  }
  if (target === undefined) return { entries: [], completeness: 'complete' as const }
  const basis = await basisOf(ports, tenant, { targets: [target] })
  if (basis === undefined) return undefined
  const owner: SettingOwner = { kind: 'asset', category: asset.category, name: asset.name }
  const found = entriesOf(
    basis.views
      .filter(view => view.target.kind === 'asset' && view.target.holdingRef === target.holdingRef)
      .map(view => ({ owner, view })),
  )
  return found === undefined ? undefined : { entries: found, completeness: basis.completeness }
}

function ownerEntries(ports: CatalogPorts, tenant: TenantId, owner: SettingOwnerQuery) {
  return owner.kind === 'asset' && owner.category !== undefined
    ? assetEntries(ports, tenant, { category: owner.category, name: owner.name })
    : kindEntries(ports, tenant, owner.kind)
}

type Prepared =
  | Readonly<{ kind: 'ready'; command: SettingsChange; pick: string | null }>
  | Extract<WriteOutcome, { kind: 'invalid' | 'not-writable' }>
function prepare(
  permissions: TenantSettingsPermissions,
  input: TenantSettingsWriteInput<unknown>,
  action: 'set' | 'clear',
  entry: Entry,
  parsed: Parsed,
): Prepared {
  if (entry.item.sensitivity === 'secret') return { kind: 'not-writable', reason: 'not-a-source' }
  const asked = { view: entry.view, itemId: entry.item.id }
  const undeclared = isPermission(entry.item) && !permissions.declared(asked)
  const sourceId = undeclared ? undefined : sourceFor(entry, action)
  if (sourceId === undefined) return { kind: 'not-writable', reason: 'not-a-source' }
  if (entry.resolution.lockedBy !== null && entry.resolution.lockedBy !== sourceId)
    return { kind: 'not-writable', reason: 'locked' }
  const planned = plan(permissions, entry, parsed)
  if (planned.kind === 'invalid') return planned
  const command: SettingsChange = {
    protocol: 'settings/1',
    requestId: parsed.operation,
    operationId: parsed.operation,
    target: structuredClone(entry.view.target) as SettingsTarget,
    definitionRef: structuredClone(entry.view.definitionRef),
    expectedRevision: Number(input.expectedRevision),
    sourceId,
    itemId: entry.item.id,
    action: planned.action,
  }
  return { kind: 'ready', command, pick: planned.pick }
}

function unsettledRow(
  permissions: TenantSettingsPermissions,
  entry: Entry,
  why: SettingsUnsettledReason,
  head: ViewHead & Readonly<{ declaration: ViewDeclaration }>,
): SettingView | undefined {
  const { view, item } = entry
  const said = { kind: 'unsettled' as const, ...saidOf(why, view) }
  if (!isPermission(item)) {
    const editable = { kind: 'no', reason: 'not-a-source' } as const
    return { ...head, ...said, shown: { ...ordinaryFactsOf(entry), editable } }
  }
  const permission = permissions.unsettled({ view, itemId: item.id })
  if (permission === undefined) return undefined
  const { title, purpose, appliesAt, ...shown } = permission
  const declaration = { ...head.declaration, title, purpose, appliesAt }
  return { ...head, declaration, ...said, shown: { kind: 'permission', ...shown } }
}

function readsOf<P>({
  ports,
  admit,
  viewsOf,
}: Readonly<{
  ports: CatalogPorts
  admit(
    principal: P,
    tenant: TenantId,
    action: TenantSettingsAction,
  ): Promise<'allowed' | 'denied' | 'unavailable'>
  viewsOf(tenant: TenantId, entries: readonly Entry[]): Promise<readonly SettingView[] | undefined>
}>): Pick<TenantSettingsFace<P>, 'list' | 'page'> {
  return {
    async list(input) {
      const admitted = await admit(input.principal, input.tenant, 'list')
      if (admitted !== 'allowed') return { kind: admitted }
      const from = input.after === null ? null : readRowCursor(input.after)
      if (from === undefined) return { kind: 'unavailable' }
      const limit = Math.min(Math.max(Math.trunc(input.limit) || 1, 1), LIST_LIMIT)
      const { scope } = input
      const isOne = scope.kind === 'asset' && scope.asset !== undefined
      const page = pageFrom(scope, from)
      const read = isOne
        ? await ownerEntries(ports, input.tenant, { kind: 'asset', ...scope.asset })
        : await pageEntries(ports, input.tenant, page)
      if (read === undefined) return { kind: 'unavailable' }
      const entries = 'items' in read ? read.items : read.entries
      const selected = entries.filter(
        entry =>
          inScope(entry.owner, scope) && (from === null || compareRows(rowOf(entry), from) > 0),
      )
      const shown = selected.slice(0, limit)
      const items = await viewsOf(input.tenant, shown)
      if (items === undefined) return { kind: 'unavailable' }
      const next = 'items' in read ? read.next : null
      const last = shown.length < selected.length ? shown.at(-1) : undefined
      return {
        kind: 'listed',
        items,
        next:
          last !== undefined
            ? rowCursorOf(rowOf(last))
            : next && rowCursorOf({ target: next, item: null }),
        completeness: read.completeness,
        ...(isOne ? {} : { captured: { page, next } }),
      }
    },
    async page({ principal, tenant, page, withoutPermissions }) {
      const admitted = await admit(principal, tenant, 'list')
      if (admitted !== 'allowed') return { kind: admitted }
      const read = await pageEntries(ports, tenant, page)
      if (read === undefined) return { kind: 'unavailable' }
      const rows = read.items.filter(
        ({ owner, item }) =>
          (owner.kind !== 'asset' || page.categories?.includes(owner.category) !== false) &&
          (withoutPermissions !== true || !isPermission(item)),
      )
      const items = await viewsOf(tenant, rows)
      return items === undefined ? { kind: 'unavailable' } : { ...read, kind: 'page', items }
    },
  }
}

export function createTenantSettings<P>(ports: TenantSettingsPorts<P>): TenantSettingsFace<P> {
  const { principals, permissions, writer, settle } = ports

  async function admit(principal: P, tenant: TenantId, action: TenantSettingsAction) {
    try {
      return await principals.admit({ principal, tenant, action })
    } catch {
      return 'unavailable' as const
    }
  }

  async function locate(
    tenant: TenantId,
    owner: SettingOwnerQuery,
    itemId: string,
  ): Promise<Located> {
    const read = await ownerEntries(ports, tenant, owner)
    if (read === undefined) return { kind: 'unavailable' }
    const matches = read.entries.filter(
      entry => sameOwner(entry.owner, owner) && entry.item.id === itemId,
    )
    if (matches.length > 1) return { kind: 'conflict' }
    const entry = matches[0]
    if (entry === undefined)
      return read.completeness === 'complete' ? { kind: 'not-visible' } : { kind: 'unavailable' }
    return { kind: 'found', entry }
  }

  async function viewOf(tenant: TenantId, entry: Entry): Promise<SettingView | undefined> {
    const { owner, view, item } = entry
    const head = { owner, item: item.id, revision: revisionOf(view) }
    const group = view.definition.groups.find(value => value.id === item.groupId)!
    const declaration = {
      title: item.presentation.title,
      purpose: item.presentation.description,
      appliesAt: ADOPTION_TEXT[item.presentation.adoption],
      clearEffect: item.presentation.clear,
      group: { id: group.id, title: group.title, description: group.description },
    }
    if (item.sensitivity === 'secret')
      return {
        ...head,
        declaration,
        kind: 'secret',
        own: 'unreadable',
        official: 'unreadable',
        editable: { kind: 'no', reason: 'not-a-source' },
      }
    if (entry.unsettled !== undefined)
      return unsettledRow(permissions, entry, entry.unsettled, { ...head, declaration })
    if (isPermission(item)) return permissionViewOf(tenant, entry, head, declaration)
    return { ...head, declaration, ...ordinaryFactsOf(entry) }
  }

  async function permissionViewOf(
    tenant: TenantId,
    entry: Entry,
    head: ViewHead,
    declaration: ViewDeclaration,
  ): Promise<SettingView | undefined> {
    const { view, item } = entry
    const permission = await permissions.view({ tenant, view, itemId: item.id })
    return permission === 'unavailable' ? undefined : permissionRow(head, declaration, permission)
  }

  async function viewsOf(
    tenant: TenantId,
    entries: readonly Entry[],
  ): Promise<SettingView[] | undefined> {
    const views: SettingView[] = []
    for (const entry of entries) {
      const view = await viewOf(tenant, entry)
      if (view === undefined) return undefined
      views.push(view)
    }
    return views
  }

  function precheck(
    input: TenantSettingsWriteInput<P>,
    entry: Entry,
    pick: string | null,
  ): () => Promise<WriteOutcome | null> {
    return async () => {
      if (revisionOf(entry.view) !== input.expectedRevision)
        return rejectedOutcome('revision_conflict')
      if (pick === null) return null
      const judged = await permissions.judge({
        tenant: input.tenant,
        view: entry.view,
        itemId: entry.item.id,
        pick,
      })
      if (judged === 'within') return null
      return judged === 'out-of-bound'
        ? { kind: 'not-writable', reason: 'out-of-bound' }
        : { kind: 'unavailable' }
    }
  }

  async function write(
    input: TenantSettingsWriteInput<P> & Readonly<{ target?: string }>,
    action: 'set' | 'clear',
    value: SettingInput | null,
  ): Promise<WriteOutcome> {
    const admitted = await admit(input.principal, input.tenant, action)
    if (admitted !== 'allowed') return { kind: admitted }
    const parsed = parseWrite(input, value)
    if (parsed.kind !== 'parsed') return parsed
    const located = await locate(input.tenant, input.owner, parsed.item)
    if (located.kind !== 'found') return located
    const { entry } = located
    if (entry.unsettled === undefined) return writeTo(input, action, parsed, entry)
    if (action === 'set' || revisionOf(entry.view) !== input.expectedRevision)
      return { kind: 'conflict' }
    return clearUnsettled(input, parsed, entry.view.target)
  }

  /** What was set can always be cleared: its target is settled first, and that may have given it up already. */
  async function clearUnsettled(
    input: TenantSettingsWriteInput<P>,
    parsed: Parsed,
    target: SettingsTarget,
  ): Promise<WriteOutcome> {
    await settle({ tenant: input.tenant, target }).catch(() => undefined)
    const again = await locate(input.tenant, input.owner, parsed.item)
    if (again.kind !== 'found') return again
    const { entry } = again
    if (entry.unsettled !== undefined) return { kind: 'unavailable' }
    const expectedRevision = revisionOf(entry.view)
    return ownValueOf(entry.view, entry.item.id) === undefined
      ? { kind: 'written', revision: expectedRevision }
      : writeTo({ ...input, expectedRevision }, 'clear', parsed, entry)
  }

  async function writeTo(
    input: TenantSettingsWriteInput<P>,
    action: 'set' | 'clear',
    parsed: Parsed,
    entry: Entry,
  ): Promise<WriteOutcome> {
    const prepared = prepare(permissions, input, action, entry, parsed)
    if (prepared.kind !== 'ready') return prepared
    const beforeWrite = precheck(input, entry, prepared.pick)
    try {
      return outcomeOf(
        await writer.write({ tenant: input.tenant, command: prepared.command, beforeWrite }),
      )
    } catch {
      return { kind: 'unknown' }
    }
  }

  const face: TenantSettingsFace<P> = {
    ...readsOf({ ports, admit, viewsOf }),
    async describe(input) {
      const admitted = await admit(input.principal, input.tenant, 'describe')
      if (admitted !== 'allowed') return { kind: admitted }
      const located = await locate(input.tenant, input.owner, input.item)
      if (located.kind !== 'found') return located
      const item = await viewOf(input.tenant, located.entry)
      return item === undefined ? { kind: 'unavailable' } : { kind: 'described', item }
    },
    set: input => write(input, 'set', input.value),
    clear: input => write(input, 'clear', null),
  }
  return Object.freeze(face)
}
