import {
  capabilityId,
  packageDigest,
  type PackageReader,
  type TenantManagement,
  type TenantPublishing,
  type TenantPublishOutcome,
} from '@omne-harness/assets'
import { list, type Contract, type Entry, type Registry } from '@omne-harness/dynamis'
import {
  judgePackage,
  readManifest,
  type Member,
  type SideName,
} from '@omne-harness/plugin-protocol'
import { PLUGIN_CATEGORY } from './category.ts'

export const STOCK_POINT = 'plugin.stock'

export type StockFile = Readonly<{ path: string; digest: string; bytes: number }>

/** One plugin the deployment came with: nothing but data, and none of it is loaded. */
export type StockItem = Readonly<{
  /** The digest of the package: the version it has once a tenant holds it. */
  version: string
  manifestText: string
  files: readonly StockFile[]
  /** The directory of the deployment the files are read from. */
  directory: string
}>

export type StockPlace = Readonly<{
  side: SideName
  point: string
  key: string
  id: string | null
  title: string | null
  code: boolean
}>

export type StockedPlugin = Readonly<{
  name: string
  summary: string
  version: string
  directory: string
  files: readonly StockFile[]
  places: readonly StockPlace[]
  needs: readonly string[]
  hosts: readonly string[]
}>

export type Stock =
  | Readonly<{ kind: 'read'; plugins: readonly StockedPlugin[] }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** Why a plugin cannot be kept in stock; null when it can. A person answers on its own for what goes on `answeredFor`. */
export function stockFault(
  { version, manifestText, files }: StockItem,
  answeredFor: readonly string[],
): string | null {
  const read = readManifest(manifestText)
  if (read.kind === 'refused') return `its manifest cannot be read: ${read.reason}`
  const judged = judgePackage(read.manifest, files)
  if (!judged.ok) return judged.reason
  if (packageDigest(files) !== version) return 'its files are not those of the version it names'
  const { manifest } = read
  const weighty = manifest.server?.members.find(({ point }) => answeredFor.includes(point))
  if (weighty !== undefined)
    return `it puts one on ${weighty.point}, which a person answers for on its own`
  if ((manifest.operator?.rows.length ?? 0) > 0)
    return 'it brings rows an operator has to trust, which a person answers for on its own'
  return null
}

export function stockEntry(item: StockItem, answeredFor: readonly string[]): Entry<StockItem> {
  const fault = stockFault(item, answeredFor)
  if (fault !== null) throw new Error(`this plugin cannot be kept in stock: ${fault}`)
  const read = readManifest(item.manifestText)
  const key = read.kind === 'read' ? read.manifest.name : ''
  return { point: STOCK_POINT, key, id: '', scope: [], rank: 0, digest: item.version, item }
}

const isCode = (member: Member): boolean => 'module' in member

function stockedOf({ version, manifestText, files, directory }: StockItem): StockedPlugin | null {
  const read = readManifest(manifestText)
  if (read.kind === 'refused') return null
  const { manifest } = read
  const { client, server } = manifest
  const placed = (side: SideName, members: readonly Member[] = []): readonly StockPlace[] =>
    members.map(member => ({
      side,
      point: member.point,
      key: member.key,
      id: member.id ?? null,
      title: member.title ?? null,
      code: isCode(member),
    }))
  return {
    name: manifest.name,
    summary: manifest.summary,
    version,
    directory,
    files,
    places: [...placed('client', client?.members), ...placed('server', server?.members)],
    needs: [...new Set([...(client?.needs ?? []), ...(server?.needs ?? [])])].sort(),
    hosts: [...(client?.outbound?.hosts ?? []), ...(server?.outbound?.hosts ?? [])],
  }
}

export function stockOf(registry: Registry | undefined): Stock {
  if (registry === undefined)
    return { kind: 'unavailable', reason: 'the registry does not answer now' }
  const read = list<StockItem>(registry, STOCK_POINT, null, [])
  if (read.kind !== 'read') return { kind: 'unavailable', reason: read.detail }
  const plugins = read.items.flatMap(({ entry }) => stockedOf(entry.item) ?? [])
  return { kind: 'read', plugins: plugins.sort((one, other) => (one.name < other.name ? -1 : 1)) }
}

export type StockAsked = Readonly<{ point?: string | undefined; key?: string | undefined }>

/** Those with a member on this place; on any point when only a key is asked. */
export const stockedAt = (
  plugins: readonly StockedPlugin[],
  { point, key }: StockAsked,
): readonly StockedPlugin[] =>
  point === undefined && key === undefined
    ? plugins
    : plugins.filter(({ places }) =>
        places.some(
          place =>
            (point === undefined || place.point === point) &&
            (key === undefined || place.key === key),
        ),
      )

/** How a tenant stands to one in stock. `other`: it holds something else under the name. */
export type StockStanding =
  | Readonly<{ kind: 'absent' | 'held' | 'disabled' }>
  | Readonly<{ kind: 'other'; version: string }>

type Asking<P> = Readonly<{ tenant: string; principal: P }>
type Refused = Exclude<TenantPublishOutcome, Readonly<{ kind: 'published' }>>

export type StockInstall =
  /** `recalled`: this very operation did it before. */
  | Readonly<{ kind: 'installed'; version: string; recalled: boolean }>
  | Readonly<{ kind: 'unchanged'; version: string; enabled: boolean }>
  /** The tenant holds something else under the name, and it stays unless a replacement is asked for. */
  | Readonly<{ kind: 'differs'; held: string; stocked: string }>
  | Readonly<{ kind: 'not-stocked' }>
  | Refused

export type StockPorts<P> = Readonly<{
  management: Pick<TenantManagement<P>, 'describe' | 'recallById'>
  publishing: Pick<TenantPublishing<P>, 'publish' | 'check'>
  open: (plugin: StockedPlugin) => PackageReader
}>

export type StockRequest<P> = Asking<P> &
  Readonly<{ operationId: string; plugin: StockedPlugin; replace: boolean }>

const capabilityOf = (name: string) => {
  const made = capabilityId(PLUGIN_CATEGORY, name)
  if (!made.ok) throw new TypeError('a manifest names its plugin')
  return made.id
}

export async function stockStanding<P>(
  management: Pick<TenantManagement<P>, 'describe'>,
  { name, version }: Pick<StockedPlugin, 'name' | 'version'>,
  { tenant, principal }: Asking<P>,
): Promise<StockStanding | Readonly<{ kind: 'denied' | 'unavailable' }>> {
  const held = await management.describe({ tenant, principal, capability: capabilityOf(name) })
  if (held.kind !== 'asset') return held
  if (held.row.version !== version) return { kind: 'other', version: held.row.version }
  return { kind: held.row.enabled ? 'held' : 'disabled' }
}

/** Publishes one in stock to the tenant as it is, by the table of what the tenant holds under its name. */
export async function installStocked<P>(
  { management, publishing, open }: StockPorts<P>,
  { tenant, principal, operationId, plugin, replace }: StockRequest<P>,
): Promise<StockInstall> {
  const asking = { tenant, principal }
  const { name, version } = plugin
  const before = await management.recallById({ ...asking, operationId })
  if (before.kind === 'denied' || before.kind === 'unavailable') return { kind: before.kind }
  if (before.kind !== 'absent') {
    const isThis =
      before.kind === 'publish' &&
      before.capability.category === PLUGIN_CATEGORY &&
      before.capability.name === name
    if (!isThis) return { kind: 'operation-conflict' }
    const { outcome } = before
    return outcome.kind === 'published'
      ? { kind: 'installed', version: outcome.version, recalled: true }
      : outcome
  }
  const content = { kind: 'directory', from: open(plugin) } as const
  const capability = capabilityOf(name)
  const publish = async (expect?: 'absent'): Promise<StockInstall> => {
    const done = await publishing.publish({ ...asking, operationId, capability, content, expect })
    return done.kind === 'published'
      ? { kind: 'installed', version: done.version, recalled: false }
      : done
  }
  const settled = async (): Promise<StockInstall | null> => {
    const standing = await stockStanding(management, plugin, asking)
    switch (standing.kind) {
      case 'absent':
        return null
      case 'held':
      case 'disabled':
        return { kind: 'unchanged', version, enabled: standing.kind === 'held' }
      case 'other':
        return { kind: 'differs', held: standing.version, stocked: version }
      default:
        return standing
    }
  }
  const standing = await settled()
  if (standing?.kind === 'differs' && replace) return publish()
  if (standing !== null) return standing
  // Its versions stay after a tenant removed it: then the name is not new though nobody holds it. Asked beforehand,
  // since a publish that was refused has used up its operation.
  const checked = await publishing.check({ ...asking, capability, content, expect: 'absent' })
  if (checked.kind === 'checked') return publish('absent')
  if (checked.kind !== 'conflict') return checked
  return (await settled()) ?? publish()
}

const text = { kind: 'text' } as const

export const stockContract: Contract = Object.freeze({
  name: STOCK_POINT,
  title: '备着的 Plugin',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the plugin (matches name in its plugin.json)',
  keyShape: Object.freeze({
    kind: 'pattern',
    pattern: '^[a-z][a-z0-9-]{0,63}$',
    says: 'lower-case letters, digits and hyphens',
  }),
  gives: 'nothing: the item is data, and nothing of it is loaded before a tenant installs it',
  item: Object.freeze({
    kind: 'data',
    fields: Object.freeze({
      version: 'string',
      manifestText: 'string',
      files: 'array',
      directory: 'string',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one whole plugin package the deployment came with',
      fields: Object.freeze({
        version: Object.freeze({ shape: text, says: 'the digest of the package' }),
        manifestText: Object.freeze({ shape: text, says: 'its plugin.json as it is written' }),
        files: Object.freeze({
          shape: Object.freeze({
            kind: 'array',
            item: Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                path: Object.freeze({ shape: text }),
                digest: Object.freeze({ shape: text }),
                bytes: Object.freeze({ shape: Object.freeze({ kind: 'integer' }) }),
              }),
            }),
          }),
          says: 'every file of the package',
        }),
        directory: Object.freeze({ shape: text, says: 'where the deployment keeps the files' }),
      }),
    }),
  }),
  resolve: 'conflict',
  binding: 'run',
  onError: 'a plugin that cannot be read is not listed',
  version: 1,
  revision: 1,
  keys: 'public',
  conformance: null,
  scopes: {
    only: 'deployment',
    why: 'grants-itself',
    note: 'What a person is offered to install came with the deployment; a plugin cannot put another in front of them.',
  } as const,
  summary:
    'The plugins this deployment came with that a tenant may install. None of them runs before that. OmneExtensions list with available true finds one by what it draws or answers.',
  trial:
    'It is put by the deployment, not published: OmneExtensions install takes one by its name.',
  example: 'the deployment puts one for each plugin it carries; no member of a plugin is put here',
} as const satisfies Contract)
