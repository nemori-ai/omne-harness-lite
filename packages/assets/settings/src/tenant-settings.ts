import { z } from 'zod'
import type { TenantId } from '@omne-harness/legal-identity'
import type { AssetTarget, SettingsChange, SettingsTarget } from './commands.ts'
import { valueValidator } from './definition.ts'
import { evaluateSettings, type SettingResolution } from './evaluation.ts'
import type { SettingsFailure, SettingsReadPort, SettingsTargetView } from './ports.ts'
import type { SettingsPreparedCommitResult } from './preparation.ts'
import {
  SettingsIdSchema,
  type SettingExperiment,
  type SettingItem,
  type SettingPresence,
  type SettingRetired,
} from './schema.ts'

export type SettingJson = z.infer<ReturnType<typeof z.json>>
export type TenantSettingsAssetQuery = Readonly<{ category?: string; name: string }>
export type TenantSettingsAssetRef = Readonly<{ category: string; name: string }>
export type SettingOwner =
  | Readonly<{ kind: 'asset'; category: string; name: string }>
  | Readonly<{ kind: 'independent'; providerId: string; definitionId: string }>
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

export type Presence = Readonly<{ kind: 'unset' }> | Readonly<{ kind: 'set'; value: SettingJson }>
export type Editable =
  | Readonly<{ kind: 'yes' }>
  | Readonly<{ kind: 'no'; reason: 'locked' | 'not-a-source' | 'prohibited-above' }>
export type SecretState = 'unset' | 'available' | 'revoked' | 'unreadable'
export type PermissionChoice = Readonly<{
  value: string
  label: string
  description: string
  permitsOperation: boolean
}>
export type PermissionEffective =
  | Readonly<{ kind: 'value'; value: string; source: 'default' | 'organization' | 'tenant' }>
  | Readonly<{ kind: 'prohibited'; by: 'organization' | 'tenant' }>
  | Readonly<{ kind: 'empty-bound' }>
  /** No governance declaration interprets the item now: what was picked is told, and nothing is let through on it. */
  | Readonly<{ kind: 'undeclared' }>
export type PermissionItemView = Readonly<{
  /** A permission row is presented by its permission, not by the stored setting item. */
  title: string
  purpose: string
  appliesAt: string
  choices: readonly PermissionChoice[]
  default: string
  own: string | null
  /** The tenant's own picks for single targets of a targeted item. */
  targets: readonly Readonly<{ target: string; pick: string }>[]
  effective: PermissionEffective
  bound: readonly string[] | null
  editable: Editable
}>
export type SettingView = Readonly<{
  owner: SettingOwner
  item: string
  revision: string
  declaration: Readonly<{
    title: string
    purpose: string
    appliesAt: string
    clearEffect: string
    group: Readonly<{ id: string; title: string; description: string }>
  }>
}> &
  (
    | Readonly<{
        kind: 'ordinary'
        valueSchema: SettingJson
        default: Presence
        own: Presence
        effective: Readonly<{
          value: Presence
          source: 'default' | 'organization' | 'tenant' | null
        }>
        lockedBy: 'organization' | null
        editable: Editable
        enumLabels?: readonly Readonly<{ value: SettingJson; title: string; description: string }>[]
        unit?: string
        byPerson?: true
        experiment?: SettingExperiment & Readonly<{ impact: string }>
        retired?: SettingRetired
      }>
    | (Readonly<{ kind: 'permission' }> &
        Omit<PermissionItemView, 'title' | 'purpose' | 'appliesAt'>)
    | Readonly<{ kind: 'secret'; own: SecretState; official: SecretState; editable: Editable }>
  )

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

export interface TenantSettings<P> {
  list(input: TenantSettingsListInput<P>): Promise<
    | Readonly<{
        kind: 'listed'
        items: readonly SettingView[]
        next: string | null
        completeness: 'complete' | 'partial'
      }>
    | ReadRefusal
  >
  describe(
    input: TenantSettingsItemInput<P>,
  ): Promise<Readonly<{ kind: 'described'; item: SettingView }> | ReadRefusal>
  set(input: TenantSettingsWriteInput<P> & Readonly<{ value: SettingInput }>): Promise<WriteOutcome>
  clear(input: TenantSettingsWriteInput<P> & Readonly<{ target?: string }>): Promise<WriteOutcome>
}

export interface TenantSettingsPrincipals<P> {
  admit(
    input: Readonly<{ principal: P; tenant: TenantId; action: TenantSettingsAction }>,
  ): Promise<'allowed' | 'denied' | 'unavailable'>
}
export type TenantSettingsCatalog = SettingsReadPort<TenantId> &
  Readonly<{
    holdingOf(tenant: TenantId, target: AssetTarget): Promise<TenantSettingsAssetRef | undefined>
    /** The target of the one holding the tenant holds for this asset, when its version declares settings; throws when it cannot be read. */
    heldTarget(tenant: TenantId, asset: TenantSettingsAssetRef): Promise<AssetTarget | undefined>
  }>
export interface TenantSettingsPermissions {
  /** Whether a governance declaration interprets this permission item now; without one its view says so. */
  declared(input: Readonly<{ view: SettingsTargetView; itemId: string }>): boolean
  view(
    input: Readonly<{ tenant: TenantId; view: SettingsTargetView; itemId: string }>,
  ): Promise<PermissionItemView | 'unavailable'>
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
}>

const LIST_LIMIT = 100
const REVISION = /^(0|[1-9][0-9]{0,14})$/
const OFFSET = /^(0|[1-9][0-9]{0,8})$/

type Entry = Readonly<{
  owner: SettingOwner
  view: SettingsTargetView
  item: SettingItem
  resolution: SettingResolution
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
function ownerKey(owner: SettingOwner): readonly string[] {
  switch (owner.kind) {
    case 'asset':
      return [owner.kind, owner.category, owner.name]
    case 'independent':
      return [owner.kind, owner.providerId, owner.definitionId]
  }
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

/** What an item is comes from its definition; whether a declaration interprets it now is asked of the permissions. */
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

function ordinaryViewOf(entry: Entry, head: ViewHead, declaration: ViewDeclaration): SettingView {
  const { view, item, resolution } = entry
  const own = ownValueOf(view, item.id)
  const lockedBy = layerOf(view, resolution.lockedBy)
  return {
    ...head,
    declaration,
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

async function ownerOf(
  catalog: Pick<TenantSettingsCatalog, 'holdingOf'>,
  tenant: TenantId,
  target: SettingsTarget,
): Promise<SettingOwner | undefined> {
  switch (target.kind) {
    case 'asset': {
      const held = await catalog.holdingOf(tenant, target)
      return held === undefined ? undefined : { kind: 'asset', ...held }
    }
    case 'independent':
      return {
        kind: 'independent',
        providerId: target.providerId,
        definitionId: target.definitionId,
      }
  }
}

/** Holding reads one listing keeps in flight: well under a tenant domain's read queue, so a listing never fills it alone. */
export const HOLDING_READS_AT_ONCE = 4

async function ownedViews(
  catalog: Pick<TenantSettingsCatalog, 'holdingOf'>,
  tenant: TenantId,
  views: readonly SettingsTargetView[],
) {
  const owners: (SettingOwner | undefined)[] = Array.from({ length: views.length })
  let next = 0
  const reader = async () => {
    while (next < views.length) {
      const at = next
      next += 1
      owners[at] = await ownerOf(catalog, tenant, views[at]!.target)
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(HOLDING_READS_AT_ONCE, views.length) }, reader))
  } catch {
    return undefined
  }
  return views.flatMap((view, at) => {
    const owner = owners[at]
    return owner === undefined ? [] : [{ owner, view }]
  })
}

/** An item given up is told of only to whom it matters: a tenant that had set it. */
const isTold = (view: SettingsTargetView, item: SettingItem): boolean =>
  item.presentation.retired === undefined || ownValueOf(view, item.id)?.kind === 'value'

function entriesOf(
  owned: readonly Readonly<{ owner: SettingOwner; view: SettingsTargetView }>[],
): Entry[] | undefined {
  const found: Entry[] = []
  for (const { owner, view } of owned) {
    const evaluated = evaluateSettings({ definition: view.definition, sources: view.state.sources })
    if (evaluated.kind !== 'complete') return undefined
    for (const item of view.definition.items) {
      const resolution = evaluated.entries.find(value => value.itemId === item.id)
      if (resolution === undefined) return undefined
      if (isTold(view, item)) found.push({ owner, view, item, resolution })
    }
  }
  return found.sort((a, b) => {
    const left = JSON.stringify([...ownerKey(a.owner), a.item.id])
    const right = JSON.stringify([...ownerKey(b.owner), b.item.id])
    return left < right ? -1 : left > right ? 1 : 0
  })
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

type CatalogPorts = Pick<TenantSettingsPorts<unknown>, 'catalog' | 'deploymentRef'>

async function basisOf(ports: CatalogPorts, tenant: TenantId, targets: readonly SettingsTarget[]) {
  try {
    const basis = await ports.catalog.read(tenant, {
      deploymentRef: ports.deploymentRef,
      mode: 'management',
      targets,
      selectionRef: null,
    })
    return 'kind' in basis ? undefined : basis
  } catch {
    return undefined
  }
}

async function kindEntries(ports: CatalogPorts, tenant: TenantId, kind: SettingsTarget['kind']) {
  const basis = await basisOf(ports, tenant, [])
  if (basis === undefined) return undefined
  const owned = await ownedViews(
    ports.catalog,
    tenant,
    basis.views.filter(view => view.target.kind === kind),
  )
  const found = owned === undefined ? undefined : entriesOf(owned)
  return found === undefined ? undefined : { entries: found, completeness: basis.completeness }
}

async function assetEntries(ports: CatalogPorts, tenant: TenantId, asset: TenantSettingsAssetRef) {
  let target: AssetTarget | undefined
  try {
    target = await ports.catalog.heldTarget(tenant, asset)
  } catch {
    return undefined
  }
  if (target === undefined) return { entries: [], completeness: 'complete' as const }
  const basis = await basisOf(ports, tenant, [target])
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

export function createTenantSettings<P>(ports: TenantSettingsPorts<P>): TenantSettings<P> {
  const { principals, permissions, writer } = ports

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
    if (isPermission(item)) return permissionViewOf(tenant, entry, head, declaration)
    return ordinaryViewOf(entry, head, declaration)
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

  type Prepared =
    | Readonly<{ kind: 'ready'; command: SettingsChange; pick: string | null }>
    | Extract<WriteOutcome, { kind: 'invalid' | 'not-writable' }>
  function prepare(
    input: TenantSettingsWriteInput<P>,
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
    const prepared = prepare(input, action, entry, parsed)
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

  const face: TenantSettings<P> = {
    async list(input) {
      const admitted = await admit(input.principal, input.tenant, 'list')
      if (admitted !== 'allowed') return { kind: admitted }
      const offset = input.after === null ? 0 : OFFSET.test(input.after) ? Number(input.after) : -1
      if (offset < 0) return { kind: 'unavailable' }
      const limit = Math.min(Math.max(Math.trunc(input.limit) || 1, 1), LIST_LIMIT)
      const { scope } = input
      const read =
        scope.kind === 'asset' && scope.asset !== undefined
          ? await ownerEntries(ports, input.tenant, { kind: 'asset', ...scope.asset })
          : await kindEntries(ports, input.tenant, scope.kind)
      if (read === undefined) return { kind: 'unavailable' }
      const selected = read.entries.filter(entry => inScope(entry.owner, scope))
      const page = selected.slice(offset, offset + limit)
      const items: SettingView[] = []
      for (const entry of page) {
        const view = await viewOf(input.tenant, entry)
        if (view === undefined) return { kind: 'unavailable' }
        items.push(view)
      }
      return {
        kind: 'listed',
        items,
        next: offset + limit < selected.length ? String(offset + limit) : null,
        completeness: read.completeness,
      }
    },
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
