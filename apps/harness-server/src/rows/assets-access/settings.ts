import type { TenantSettingsPort } from '@omne-harness/assets-access'
import {
  compareRows,
  readRowCursor,
  rowCursorOf,
  type SettingsRange,
  type SettingsRowKey,
} from '@omne-harness/settings'
import type { CatalogReading } from '../governance/catalog-reading.ts'
import type { SecretItemInput, SecretSettings, SecretView } from '../settings/ports.ts'

export type SettingsSources = Readonly<{
  secrets(): SecretSettings | undefined
  catalog(): CatalogSettings | undefined
  /** How one list reads the catalog: once for its secrets and its settings together, kept no longer than the list. */
  reading(): CatalogReading | undefined
}>
type CatalogSettings = Omit<TenantSettingsPort, 'list'> &
  Readonly<{
    list(
      input: Parameters<TenantSettingsPort['list']>[0],
      reading?: CatalogReading,
    ): Promise<ListAnswer & Readonly<{ captured?: SettingsRange }>>
  }>

type Port = TenantSettingsPort
type ListInput = Parameters<Port['list']>[0]
type Listed = Extract<Awaited<ReturnType<Port['list']>>, { kind: 'listed' }>
type ListAnswer = Awaited<ReturnType<Port['list']>>
type WriteOutcome = Awaited<ReturnType<Port['set']>>
type ItemInput = Parameters<Port['describe']>[0]

const SECRET_REVISION = '0'
const LIST_LIMIT = 100
const NOTHING: Listed & Readonly<{ captured?: SettingsRange }> = Object.freeze({
  kind: 'listed',
  items: [],
  next: null,
  completeness: 'complete',
})
const UNAVAILABLE = Object.freeze({ kind: 'unavailable' } as const)
const CONFLICT = Object.freeze({ kind: 'conflict' } as const)
const INVALID = Object.freeze({ kind: 'invalid' } as const)

function limitOf(limit: number): number {
  return Math.min(Math.max(Math.trunc(limit) || 1, 1), LIST_LIMIT)
}

type AssetQuery = Readonly<{ category?: string; name: string }>

function secretItemOf(input: ItemInput, asset: AssetQuery): SecretItemInput {
  return { principal: input.principal, tenant: input.tenant, asset, item: input.item }
}

function assetOf(owner: ItemInput['owner']): AssetQuery | undefined {
  if (owner.kind !== 'asset') return undefined
  return owner.category === undefined
    ? { name: owner.name }
    : { category: owner.category, name: owner.name }
}

type Row = Listed['items'][number]
function recognised(answer: Awaited<ReturnType<Port['describe']>>): WriteOutcome {
  if (answer.kind === 'described') return INVALID
  return answer
}

export function unifySettings(sources: SettingsSources): TenantSettingsPort {
  /** One capture serves the settings of a page and its secrets, and each secret stands with its asset. */
  async function list(input: ListInput): Promise<ListAnswer> {
    const { principal, tenant, scope } = input
    const reading = sources.reading()
    const listed = (await sources.catalog()?.list(input, reading)) ?? UNAVAILABLE
    if (scope.kind === 'independent') return listed
    const { asset } = scope
    const isUnseen = listed.kind === 'not-visible' && asset !== undefined
    if (listed.kind !== 'listed' && !isUnseen) return listed
    const { captured, ...answer } = listed.kind === 'listed' ? listed : NOTHING
    const secrets = await sources.secrets()?.list({
      principal,
      tenant,
      ...(asset === undefined ? {} : { asset }),
      ...(captured === undefined ? {} : { range: captured }),
      reading,
    })
    if (secrets?.kind !== 'listed') return secrets ?? UNAVAILABLE
    if (isUnseen && secrets.items.length === 0) return { kind: 'not-visible' }
    return { ...answer, ...together(input, answer, secrets.items) }
  }

  async function describe(input: ItemInput) {
    const catalog = sources.catalog()
    const asset = assetOf(input.owner)
    if (asset === undefined) return catalog === undefined ? UNAVAILABLE : catalog.describe(input)
    const secretFace = sources.secrets()
    if (secretFace === undefined) return UNAVAILABLE
    const described = await secretFace.describe(secretItemOf(input, asset))
    if (described.kind !== 'not-visible') return described
    return catalog === undefined ? UNAVAILABLE : catalog.describe(input)
  }

  async function setSecret(
    input: Parameters<Port['set']>[0],
    asset: AssetQuery,
    secret: string,
  ): Promise<WriteOutcome> {
    if (input.expectedRevision !== SECRET_REVISION) return CONFLICT
    const secretFace = sources.secrets()
    if (secretFace === undefined) return UNAVAILABLE
    const written = await secretFace.set({ ...secretItemOf(input, asset), secret })
    if (written.kind !== 'not-visible') return written
    const catalog = sources.catalog()
    return catalog === undefined ? UNAVAILABLE : recognised(await catalog.describe(input))
  }

  async function setValue(input: Parameters<Port['set']>[0]): Promise<WriteOutcome> {
    const catalog = sources.catalog()
    if (catalog === undefined) return UNAVAILABLE
    const written = await catalog.set(input)
    const asset = assetOf(input.owner)
    if (written.kind !== 'not-visible' || asset === undefined) return written
    const secretFace = sources.secrets()
    return secretFace === undefined
      ? UNAVAILABLE
      : recognised(await secretFace.describe(secretItemOf(input, asset)))
  }

  async function clearSecret(
    input: Parameters<Port['clear']>[0],
    asset: AssetQuery,
  ): Promise<WriteOutcome> {
    const secretFace = sources.secrets()
    if (secretFace === undefined) return UNAVAILABLE
    const item = secretItemOf(input, asset)
    if (input.expectedRevision === SECRET_REVISION) return secretFace.clear(item)
    const described = await secretFace.describe(item)
    if (described.kind === 'described') return CONFLICT
    return described
  }

  async function clear(input: Parameters<Port['clear']>[0]): Promise<WriteOutcome> {
    const asset = assetOf(input.owner)
    const cleared = asset === undefined ? undefined : await clearSecret(input, asset)
    if (cleared !== undefined && cleared.kind !== 'not-visible') return cleared
    const catalog = sources.catalog()
    return catalog === undefined ? UNAVAILABLE : catalog.clear(input)
  }

  async function set(input: Parameters<Port['set']>[0]): Promise<WriteOutcome> {
    const asset = assetOf(input.owner)
    return input.value.kind === 'secret' && asset !== undefined
      ? setSecret(input, asset, input.value.secret)
      : setValue(input)
  }

  return Object.freeze({ list, describe, set, clear } satisfies TenantSettingsPort)
}

const placeOf = ({ owner, item }: Pick<Row, 'owner' | 'item'>): SettingsRowKey => ({
  target:
    owner.kind === 'asset' ? [owner.category, owner.name] : [owner.providerId, owner.definitionId],
  item,
})

const isSame = (a: Row, b: Row) => compareRows(placeOf(a), placeOf(b)) === 0

/** The rows of a page with what is known of its secrets, and with the secrets of what the release brings and the tenant does not hold. */
function together(
  { after, limit }: ListInput,
  listed: Pick<Listed, 'items' | 'next'>,
  secrets: readonly SecretView[],
): Pick<Listed, 'items' | 'next'> {
  const from = after === null ? undefined : readRowCursor(after)
  const to = listed.next === null ? undefined : readRowCursor(listed.next)
  const items: Row[] = listed.items.map(row =>
    row.kind === 'secret' ? (secrets.find(view => isSame(view, row)) ?? row) : row,
  )
  items.push(
    ...secrets.filter(view => {
      const at = placeOf(view)
      return (
        !listed.items.some(row => isSame(row, view)) &&
        (from === undefined || compareRows(at, from) > 0) &&
        (to === undefined || compareRows(at, to) <= 0)
      )
    }),
  )
  items.sort((a, b) => compareRows(placeOf(a), placeOf(b)))
  const most = limitOf(limit)
  if (items.length <= most) return { items, next: listed.next }
  const page = items.slice(0, most)
  return { items: page, next: rowCursorOf(placeOf(page.at(-1)!)) }
}
