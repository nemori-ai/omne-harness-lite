import {
  UNKNOWN_PUBLISHER,
  capabilityId,
  packageValue,
  withinDirectory,
  type AssetContent,
  type CapabilityId,
  type AssetLayerSource,
  type AssetRow,
  type CategoryContracts,
  type CategoryElsewhere,
  type ElsewhereEntry,
  type JsonValue,
  type StoreChange,
  type StoreOperation,
  type StorePublication,
  type TenantLayerStore,
  withPlaced,
  type AssetEntry,
} from '@omne-harness/assets'
import { originOf } from './origin.ts'
import { manifestOf, publishedAssetRef } from './packages.ts'
import type { PublicationRecall } from './results.ts'
import { publishRejected } from './tenant-publisher.ts'
import type { Failure } from './schema.ts'
import type { Mutation } from './schema.ts'
import type {
  AssetsListResult,
  AssetsLocal,
  AssetsOperationRecord,
  AssetsOperationResult,
} from './types.ts'

type Listed = Extract<AssetsListResult, { kind: 'page' }>['items'][number]

const UNAVAILABLE = Object.freeze({ kind: 'unavailable' } as const)

function rowOf(item: Listed): AssetRow {
  const capability = capabilityId(item.category, item.name)
  if (!capability.ok) throw new TypeError('A held asset has an incomplete capability')
  return {
    capability: capability.id,
    layer: 'tenant',
    asset: item.assetRef,
    version: item.version,
    selection: item.selection,
    enabled: item.enabled,
    holding: item.holdingRef,
    origin: item.origin,
    summary: item.summary,
  }
}

/** A directory version shows its files, never their bytes; a data version shows its body. */
function contentOf(directory: boolean, body: JsonValue): AssetContent {
  const manifest = directory ? manifestOf(body) : undefined
  return manifest === undefined
    ? { kind: 'data', body }
    : {
        kind: 'directory',
        entries: manifest.entries.map(({ path, bytes }) => ({ path, bytes })),
      }
}

const CHANGE_REJECTIONS: Partial<Record<Failure['reason'], StoreChange>> = {
  revision_conflict: { kind: 'conflict' },
  holding_removed: { kind: 'conflict' },
  holding_withdrawn: { kind: 'conflict' },
  missing_definition: { kind: 'conflict' },
  operation_conflict: { kind: 'operation-conflict' },
}

function publicationOf(recalled: PublicationRecall): StorePublication {
  switch (recalled.kind) {
    case 'published': {
      const capability = capabilityId(recalled.category, recalled.name)
      if (!capability.ok) return UNAVAILABLE
      const { version, holdingRef, changed } = recalled
      return { kind: 'published', capability: capability.id, version, holdingRef, changed }
    }
    case 'not_found':
      return { kind: 'not-found' }
    case 'unknown':
      return recalled
    case 'rejected':
      return publishRejected(recalled.reason)
  }
}

function changeOf(result: AssetsOperationResult): StoreChange | Readonly<{ kind: 'not-found' }> {
  switch (result.kind) {
    case 'committed':
      return { kind: 'committed', changed: result.changed }
    case 'not_found':
      return { kind: 'not-found' }
    case 'unknown':
      return { kind: 'unknown' }
    case 'rejected':
      return CHANGE_REJECTIONS[result.reason] ?? UNAVAILABLE
  }
}

const NOT_FOUND = Object.freeze({ kind: 'not-found' } as const)
type Recorded = Extract<AssetsOperationRecord, Readonly<{ kind: 'recorded' }>>

/** The capability a holding names now; null when the holding cannot be read. */
async function capabilityOfHolding(local: AssetsLocal, holdingRef: string, scopeRef: string) {
  const read = await local.readHolding({ holdingRef, scopeRef })
  if (read.kind !== 'holding') return null
  const capability = capabilityId(read.holding.category, read.holding.name)
  return capability.ok ? capability.id : null
}

function publishedOf(
  command: Extract<Mutation, Readonly<{ kind: 'publishAndHold' }>>,
  result: Recorded['result'],
): StoreOperation {
  const capability = capabilityId(command.category, command.name)
  if (!capability.ok) return UNAVAILABLE
  const { version } = command
  const outcome =
    result.kind === 'committed'
      ? {
          kind: 'published' as const,
          version,
          holdingRef: command.holding.holdingRef,
          changed: result.changed,
        }
      : publishRejected(result.reason)
  return { kind: 'publish', capability: capability.id, version, outcome }
}

/** Only a publication and hold, an enablement or a removal of this tenant's layer is an operation here. */
async function operationOf(
  local: AssetsLocal,
  tenantRef: string,
  { command, result }: Recorded,
): Promise<StoreOperation> {
  if (command.kind === 'publishAndHold')
    return command.holding.scopeRef === tenantRef ? publishedOf(command, result) : NOT_FOUND
  if (command.kind !== 'changeHolding' || command.scopeRef !== tenantRef) return NOT_FOUND
  const { change, holdingRef } = command
  if (change.kind !== 'remove' && change.kind !== 'setEnabled') return NOT_FOUND
  const answer = changeOf(result)
  if (answer.kind === 'not-found') return UNAVAILABLE
  const capability = await capabilityOfHolding(local, holdingRef, tenantRef)
  return { kind: 'change', holding: holdingRef, capability, change, answer }
}

const BROUGHT = 'brought:'

/** A definition a plugin brought, as a row: no holding of its own, so its holding names the plugin, and nothing can change it alone. */
function broughtRow(
  entry: AssetEntry,
  from: string,
  summary: AssetRow['summary'] = null,
): AssetRow {
  const { category, name } = entry.capability
  return {
    ...entry,
    from,
    holding: `${BROUGHT}${from}/${category}/${name}`,
    origin: 'customized',
    summary,
  }
}

type Bringer = Readonly<{ asset: string; version: string; enabled: boolean }>

async function bringerOf(
  local: AssetsLocal,
  from: string,
): Promise<Bringer | 'unread' | undefined> {
  const at = from.indexOf(':')
  const capability = capabilityId(from.slice(0, at), from.slice(at + 1))
  if (at < 1 || !capability.ok) return undefined
  const read = await local.readHeldCapability({ capability: capability.id })
  if (read.kind === 'rejected') return 'unread'
  if (read.kind !== 'holding' || read.selected === null) return undefined
  const { holding, selected } = read
  return { asset: holding.assetRef, version: selected.version, enabled: holding.enabled }
}

function elsewhereRow(
  category: string,
  item: ElsewhereEntry,
  bringer: Bringer,
): AssetRow | undefined {
  const capability = capabilityId(category, item.name)
  if (!capability.ok) return undefined
  const { from, summary } = item
  const { asset, version, enabled } = bringer
  const entry: AssetEntry = {
    capability: capability.id,
    layer: 'tenant',
    asset,
    version,
    selection: 'pinned',
    enabled,
    from,
  }
  return broughtRow(entry, from, summary)
}

type Elsewhere = Readonly<{
  rows: readonly Readonly<{ row: AssetRow; item: ElsewhereEntry }>[]
  completeness: 'complete' | 'partial'
}>

/** What a category has elsewhere for this tenant, as rows; partial while its owner cannot tell all of it. */
async function elsewhereRows(
  local: AssetsLocal,
  category: string,
  tenantRef: string,
  elsewhere: CategoryElsewhere | undefined,
): Promise<Elsewhere> {
  if (elsewhere === undefined) return { rows: [], completeness: 'complete' }
  try {
    const { entries: items, completeness } = await elsewhere.list(tenantRef)
    const froms = [...new Set(items.map(({ from }) => from))]
    const found = await Promise.all(froms.map(from => bringerOf(local, from)))
    const rows = await Promise.all(
      items.map(async item => {
        const bringer = found[froms.indexOf(item.from)]
        const row =
          bringer === undefined || bringer === 'unread'
            ? undefined
            : elsewhereRow(category, item, bringer)
        return row === undefined ? [] : [{ row, item }]
      }),
    )
    return { rows: rows.flat(), completeness: found.includes('unread') ? 'partial' : completeness }
  } catch {
    return { rows: [], completeness: 'partial' }
  }
}

export type PlacedItem = Readonly<{
  asset: string
  version: string
  enabled: boolean
  from: string
  within?: string
  valueAt?: string
}>

type HeldAnswer = Awaited<ReturnType<TenantLayerStore['held']>>
type FilesAnswer = Awaited<ReturnType<TenantLayerStore['files']>>

function broughtReads(local: AssetsLocal, capability: CapabilityId, item: PlacedItem) {
  const whole = local.packages.reader({ assetRef: item.asset, version: item.version })
  const entry: AssetEntry = {
    capability,
    layer: 'tenant',
    asset: item.asset,
    version: item.version,
    selection: 'pinned',
    enabled: item.enabled,
    from: item.from,
  }
  return {
    async held(): Promise<HeldAnswer> {
      let content: AssetContent | undefined
      if (item.valueAt !== undefined) {
        const body = await packageValue(whole, item.valueAt)
        content = body === undefined ? undefined : { kind: 'data', body }
      } else if (item.within !== undefined) {
        const listed = await withinDirectory(whole, item.within).manifest()
        content =
          'ok' in listed
            ? {
                kind: 'directory',
                entries: listed.ok.entries.map(({ path, bytes }) => ({ path, bytes })),
              }
            : undefined
      }
      if (content === undefined) return UNAVAILABLE
      return {
        kind: 'held',
        row: broughtRow(entry, item.from),
        revision: 0,
        content,
        settings: false,
      }
    },
    async files(): Promise<FilesAnswer> {
      if (item.valueAt !== undefined) {
        const body = await packageValue(whole, item.valueAt)
        return body === undefined ? UNAVAILABLE : { kind: 'body', version: item.version, body }
      }
      return item.within === undefined
        ? UNAVAILABLE
        : { kind: 'files', version: item.version, from: withinDirectory(whole, item.within) }
    },
  }
}

/** The tenant layer of one tenant's local assets, as the management service reads and changes it. */
export function createTenantLayerStore(
  local: AssetsLocal,
  tenantRef: string,
  categories: CategoryContracts,
  layers: readonly AssetLayerSource[],
  placed: (category: string) => readonly AssetEntry[] = () => [],
  placedItem: (capability: CapabilityId) => PlacedItem | undefined = () => undefined,
  elsewhere: (category: string) => CategoryElsewhere | undefined = () => undefined,
): TenantLayerStore {
  /** A tool of the release is held as data though its category takes a directory: it has no files to read. */
  const isDirectory = ({ category }: CapabilityId, body: JsonValue): boolean =>
    categories.lookup(category)?.layout !== undefined && manifestOf(body) !== undefined
  const brought = (capability: CapabilityId) => {
    const item = placedItem(capability)
    return item === undefined ? undefined : broughtReads(local, capability, item)
  }
  const fromElsewhere = async (capability: CapabilityId) => {
    const { category, name } = capability
    const read = await elsewhereRows(local, category, tenantRef, elsewhere(category))
    const found = read.rows.find(({ row }) => row.capability.name === name)
    return found ?? (read.completeness === 'complete' ? 'absent' : 'unread')
  }
  return Object.freeze({
    async list(request) {
      const read = await local.listHeld(request)
      if (read.kind === 'rejected')
        return read.reason === 'invalid_input' ? { kind: 'invalid' } : UNAVAILABLE
      const others = await elsewhereRows(
        local,
        request.category,
        tenantRef,
        elsewhere(request.category),
      )
      const brought = [
        ...placed(request.category).flatMap(entry =>
          entry.from === undefined ? [] : [broughtRow(entry, entry.from)],
        ),
        ...others.rows.map(({ row }) => row),
      ]
      const page = { kind: 'page' as const, items: read.items.map(rowOf), next: read.next }
      return { ...withPlaced(page, brought, request), completeness: others.completeness }
    },
    async held(capability) {
      const read = await local.readHeldCapability({ capability })
      if (read.kind === 'rejected') return UNAVAILABLE
      if (read.kind === 'absent' || read.selected === null) {
        const placedHere = await brought(capability)?.held()
        if (placedHere !== undefined) return placedHere
        const other = await fromElsewhere(capability)
        if (other === 'unread') return UNAVAILABLE
        if (other === 'absent') return { kind: 'absent' }
        const { row, item } = other
        const standing = row.enabled
          ? ({ kind: 'selected' } as const)
          : ({ kind: 'filtered', reason: 'disabled', by: item.from } as const)
        const content = { kind: 'data', body: item.body } as const
        return { kind: 'held', row, revision: 0, content, settings: false, standing }
      }
      const { holding, selected } = read
      const lookup = { assetRef: holding.assetRef, version: selected.version }
      const [stored, record] = await Promise.all([
        local.readSummary(lookup),
        local.readVersion(lookup),
      ])
      if (stored.kind !== 'summary' || record.kind !== 'version') return UNAVAILABLE
      const directory = categories.lookup(capability.category)?.layout !== undefined
      return {
        kind: 'held',
        row: {
          capability,
          layer: 'tenant',
          asset: holding.assetRef,
          version: selected.version,
          selection: holding.selection.kind,
          enabled: holding.enabled,
          holding: holding.holdingRef,
          origin: originOf(holding),
          summary: stored.summary,
          publisher: record.version.publisher ?? UNKNOWN_PUBLISHER,
        },
        revision: holding.revision,
        content: contentOf(directory, selected.body),
        settings: selected.definitionRef !== null,
      }
    },
    async files(capability) {
      const read = await local.readHeldCapability({ capability })
      if (read.kind === 'rejected') return UNAVAILABLE
      if (read.kind === 'absent' || read.selected === null) {
        const placedHere = await brought(capability)?.files()
        if (placedHere !== undefined) return placedHere
        const other = await fromElsewhere(capability)
        if (other === 'unread') return UNAVAILABLE
        return other === 'absent'
          ? { kind: 'absent' }
          : { kind: 'body', version: other.row.version, body: other.item.body }
      }
      const { version, body } = read.selected
      if (!isDirectory(capability, body)) return { kind: 'body', version, body }
      const from = local.packages.reader({ assetRef: read.holding.assetRef, version })
      return { kind: 'files', version, from }
    },
    async version(capability, version) {
      const assetRef = publishedAssetRef(capability)
      const read = await local.readVersion({ assetRef, version })
      if (read.kind === 'rejected')
        return read.reason === 'invalid_input' ? { kind: 'absent' } : UNAVAILABLE
      if (read.kind === 'absent') return read
      if (!isDirectory(capability, read.version.body))
        return { kind: 'body', version, body: read.version.body }
      return { kind: 'files', version, from: local.packages.reader({ assetRef, version }) }
    },
    async holding(holdingRef) {
      if (holdingRef.startsWith(BROUGHT))
        return { kind: 'brought', from: holdingRef.slice(BROUGHT.length).split('/')[0] ?? '' }
      const read = await local.readHolding({ holdingRef, scopeRef: tenantRef })
      if (read.kind === 'rejected') return UNAVAILABLE
      if (read.kind === 'absent' || read.holding.state === 'withdrawn') return { kind: 'absent' }
      const { state, enabled, revision } = read.holding
      return { kind: 'holding', state, enabled, origin: originOf(read.holding), revision }
    },
    async change({ operationId, holdingRef, expectedRevision, change }) {
      const result = await local.changeHolding({
        operationId,
        holdingRef,
        scopeRef: tenantRef,
        expectedRevision,
        change,
      })
      const answer = changeOf(result)
      return answer.kind === 'not-found' ? UNAVAILABLE : answer
    },
    async recall(input) {
      return changeOf(await local.recallChange(input))
    },
    async recallPublication(operationId) {
      return publicationOf(await local.recallPublication(operationId))
    },
    async recallById(operationId) {
      const read = await local.readOperation(operationId)
      if (read.kind === 'not_found') return NOT_FOUND
      return read.kind === 'recorded' ? operationOf(local, tenantRef, read) : UNAVAILABLE
    },
    uploads: local.uploads,
    layers,
  } satisfies TenantLayerStore)
}
