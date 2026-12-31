import type { CategoryEffect, PublishContent, RefusedLine } from '@omne-harness/assets'
import {
  IMAGE_SUFFIXES,
  MANIFEST_FILE,
  lacksText,
  memberName,
  pointsThere,
  readManifest,
  type Failure,
  type Kept,
  type PluginFailureLine,
  type PluginManifest,
  type PointRules,
} from '@omne-harness/plugin-protocol'
import { shapeProblem, type Shape } from '@omne-harness/shape'
import { oauthClientItems } from './category.ts'
import { pluginImpact, type KnownPoint } from './effect.ts'
import { pluginPlacement, type ServerTold } from './placement.ts'
import type { ListedPlugins } from './held.ts'

/** What one connected client last told: the points it has, and how each plugin it was to load came out. */
export type ToldByClient = Readonly<{
  client: string
  points: readonly Readonly<{
    name: string
    contract?: Readonly<{
      arity?: string
      item: Readonly<{
        kind: string
        fields?: readonly Readonly<{ name: string; kind: string }>[]
        shape?: string
      }>
      keyShape?: string
      binding: string
      scopes?: Readonly<{ why: string; note: string }>
      title?: string
      keyFrom?: string | null
      version?: number
      revision?: number
    }>
    form?: Readonly<{ gives: string; example: string }>
    dataKeys?: readonly Readonly<{ name: string }>[]
  }>[]
  parts?: readonly Readonly<{ name: string; label: string }>[]
  ports?: readonly Readonly<{ key: string }>[]
  plugins: readonly Readonly<{
    name: string
    version: string
    state: 'loaded' | 'failed' | 'held'
    reason: string | null
    waiting?: readonly string[]
    refused?: readonly RefusedLine[]
    failures?: readonly PluginFailureLine[]
    notCarried?: readonly Spot[]
    elsewhere?: readonly Spot[]
  }>[]
}>

type Spot = Readonly<{ point: string; key: string; id?: string }>
type ServerStates = ReadonlyMap<string, Kept> | null | undefined

export type PluginEffectPorts = Readonly<{
  listed(tenant: string): Promise<ListedPlugins>
  serverPoints(tenant: string): readonly KnownPoint[]
  serverPorts?(tenant: string): readonly string[]
  serverProtocols?(tenant: string): readonly string[]
  /** The connected clients of one tenant; undefined when they cannot be read now. They may be read elsewhere. */
  clients(
    tenant: string,
  ): readonly ToldByClient[] | undefined | Promise<readonly ToldByClient[] | undefined>
  /** How the server stands with each plugin of one tenant, by name; null when this tree loads no plugin on the server, undefined when it cannot be read now. */
  server(tenant: string): ServerStates | Promise<ServerStates>
  /** What the server loader kept of one plugin, newest first; undefined when it cannot be asked. */
  failures?(tenant: string, name: string): readonly Failure[] | undefined
  lockedBy?(tenant: string, point: string, key: string, id: string): string | undefined
  consents?(manifest: PluginManifest): readonly string[]
}>

function serverTold(
  states: ReadonlyMap<string, Kept> | undefined,
  name: string,
  held: string,
): ServerTold {
  if (states === undefined) return { state: 'unread', reason: null }
  const kept = states.get(name)
  if (kept === undefined || `sha256:${kept.version}` !== held) return { state: null, reason: null }
  if (kept.kind === 'waiting') return { state: 'waiting', reason: lacksText(kept.lacks) }
  if (kept.kind === 'loaded')
    return {
      state: 'loaded',
      reason: null,
      present: pointsThere(kept.present),
      ...(kept.aside !== undefined && { aside: kept.aside }),
    }
  if (kept.kind === 'loading' && kept.over === kept.version)
    return {
      state: 'loaded',
      reason: null,
      present: pointsThere(kept.overPresent),
      ...(kept.overAside !== undefined && { aside: kept.overAside }),
      next: pointsThere(kept.present),
    }
  return { state: kept.kind, reason: kept.kind === 'failed' ? kept.reason : null }
}

const INSTALLED_WHOLE: ServerTold = Object.freeze({ state: 'loaded', reason: null })

const unreadAdvice = (unread: readonly string[]): string | null =>
  unread.length === 0
    ? null
    : `${MANIFEST_FILE} has fields that are not read: ${unread.join(', ')}. A manifest reads schema, name, summary, kind, client and server; members go under client or server.`

const UNREAD = Object.freeze({
  kind: 'unavailable' as const,
  reason: 'what the tenant holds cannot be read now',
})
const notHeld = (name: string) =>
  ({ kind: 'unavailable', reason: `the tenant holds no plugin named ${name}` }) as const

const WORN =
  'This is a skin: its members count while it is the skin worn. With one skin enabled the interface wears it; with more, the one a person chose on the assets page.'
const wornAdvice = (manifest: PluginManifest): string | null =>
  manifest.kind === 'skin' ? WORN : null

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function ownGateId(gate: unknown): readonly string[] {
  return isRecord(gate) && typeof gate['id'] === 'string' && gate['id'] !== 'invoke'
    ? [gate['id']]
    : []
}

function gateIdsInRecord(pluginName: string, data: unknown): readonly string[] {
  const asset = isRecord(data) ? data['asset'] : undefined
  const raw = isRecord(data) ? data['gates'] : undefined
  const own = isRecord(asset) && asset['category'] === 'plugin' && asset['name'] === pluginName
  return own && Array.isArray(raw) ? raw.flatMap(ownGateId) : []
}

function declaredGateIds(manifest: PluginManifest): readonly string[] {
  return (manifest.server?.members ?? []).flatMap(member =>
    'data' in member ? gateIdsInRecord(manifest.name, member.data) : [],
  )
}

function declaredSecretIds(manifest: PluginManifest): readonly string[] {
  const credentials = (manifest.server?.outbound?.credentials ?? []).map(each => each.name)
  const oauth = (manifest.server?.oauth?.clients ?? []).flatMap((_, index) => {
    const { id, secret } = oauthClientItems(index + 1)
    return [id, secret]
  })
  return [...credentials, ...oauth]
}

function labeledStep(label: string, items: readonly string[]): string | null {
  return items.length === 0 ? null : `${label} (${items.join(', ')})`
}

function personStepsAdvice(
  manifest: PluginManifest,
  change: string,
  consents: readonly string[] = [],
): string | null {
  if (change !== 'publish' && change !== 'enable') return null
  const parts = [
    labeledStep('secrets to set on the settings page', declaredSecretIds(manifest)),
    labeledStep('permission gates to allow', declaredGateIds(manifest)),
    labeledStep('to allow on its page before it has them, the rest works without', consents),
    labeledStep(
      'screen window to pick',
      (manifest.client?.needs ?? []).filter(need => need === 'observe'),
    ),
  ].filter(each => each !== null)
  return parts.length === 0 ? null : `Steps only a person can do: ${parts.join('; ')}.`
}

const joined = (advice: readonly (string | null)[]): string | null =>
  advice.filter(each => each !== null).join(' ') || null

type Sized = Readonly<{ path: string; bytes: number }>

const MIB = 1024 * 1024
const LARGE_IMAGE_BYTES = 2 * MIB
const largeAdvice = (large: readonly Sized[]): string | null =>
  large.length === 0
    ? null
    : `Images over 2 MiB: ${large.map(({ path, bytes }) => `${path} (${(bytes / MIB).toFixed(1)} MiB)`).join(', ')}. The interface decodes an image each time it loads it, so these make it slower to show: make them smaller (compress them, or scale them to the size they are shown) before you publish.`

const largeImages = (entries: readonly Sized[]): readonly Sized[] =>
  entries.filter(
    ({ path, bytes }) =>
      bytes > LARGE_IMAGE_BYTES && IMAGE_SUFFIXES.some(suffix => path.endsWith(suffix)),
  )

type Written = Readonly<{
  manifest: PluginManifest
  unread: readonly string[]
  large: readonly Sized[]
  files?: readonly string[]
}>
type Listed = Extract<ListedPlugins, { kind: 'read' }>['plugins']

function sameLayer(manifest: PluginManifest, name: string, held: Listed): Listed {
  return held.filter(
    other =>
      other.name === name ||
      (!other.official && manifest.kind !== 'skin' && other.manifest.kind !== 'skin'),
  )
}

async function manifestIn(content: PublishContent): Promise<Written | string> {
  if (content.kind !== 'directory') return 'a plugin is published from a directory'
  const files = await content.from.manifest()
  if (!('ok' in files)) return `the directory cannot be read: ${files.failure}`
  const entry = files.ok.entries.find(found => found.path === MANIFEST_FILE)
  if (entry === undefined) return `the directory has no ${MANIFEST_FILE}`
  const opened = await content.from.open(entry.path, entry.digest)
  if (!('ok' in opened)) return `${MANIFEST_FILE} cannot be read: ${opened.failure}`
  const read = readManifest(new TextDecoder().decode(opened.ok))
  if (read.kind !== 'read') return `${MANIFEST_FILE}: ${read.reason}`
  return {
    manifest: read.manifest,
    unread: read.unread,
    large: largeImages(files.ok.entries),
    files: files.ok.entries.map(each => each.path),
  }
}

function parsedShape(raw: string | undefined): Shape | undefined {
  if (raw === undefined) return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    return shapeProblem(parsed) === null ? (parsed as Shape) : undefined
  } catch {
    return undefined
  }
}

const ARITIES: readonly string[] = ['one', 'list', 'keyed-one', 'keyed-list']

function clientRulesOf(
  contract: NonNullable<ToldByClient['points'][number]['contract']>,
): PointRules {
  const shape = parsedShape(contract.item.shape)
  const keyShape = parsedShape(contract.keyShape)
  const arity = ARITIES.includes(contract.arity ?? '')
    ? (contract.arity as PointRules['arity'])
    : 'keyed-one'
  const fields = Object.fromEntries(
    (contract.item.fields ?? []).map(field => [field.name, field.kind]),
  ) as PointRules['item']['fields']
  return {
    arity,
    binding: contract.binding === 'build' ? 'build' : 'run',
    item: {
      kind: contract.item.kind as PointRules['item']['kind'],
      fields,
      ...(shape !== undefined && { shape }),
    },
    ...(keyShape !== undefined && { keyShape }),
    ...(contract.scopes !== undefined && {
      scopes: { only: 'deployment', ...contract.scopes },
    }),
  }
}

/** The points of the clients, each as the first client that tells of it tells it; one told by name alone takes anything. */
function clientPoints(clients: readonly ToldByClient[]): readonly KnownPoint[] {
  const known = new Map<string, KnownPoint>()
  const labels: Record<string, string> = {}
  for (const { parts = [] } of clients) for (const { name, label } of parts) labels[name] ??= label
  for (const { points } of clients)
    for (const { name, contract, dataKeys, form } of points) {
      if (known.has(name)) continue
      const takes = contract === undefined ? null : contract.item.kind === 'data' ? 'data' : 'code'
      const when = contract === undefined ? null : contract.binding === 'run' ? 'running' : 'build'
      const names = dataKeys === undefined ? {} : { dataKeys: dataKeys.map(each => each.name) }
      const scopes = contract?.scopes
      const closed = scopes === undefined ? {} : { closed: { why: scopes.why, note: scopes.note } }
      const title = contract?.title === undefined ? {} : { title: contract.title }
      const keyed = typeof contract?.keyFrom === 'string' ? { keyTitles: labels } : {}
      const rules = contract === undefined ? undefined : clientRulesOf(contract)
      const { version, revision } = contract ?? {}
      const declared = version !== undefined && revision !== undefined
      known.set(name, {
        name,
        side: 'client',
        takes,
        when,
        ...(form !== undefined && { form: true as const, codeGives: form.gives }),
        ...(rules !== undefined && { rules }),
        ...names,
        ...closed,
        ...title,
        ...keyed,
        ...(declared && { version: `${String(version)}.${String(revision)}` }),
      })
    }
  return [...known.values()]
}

const clientSpotId = (point: string, key: string, id: string): string | null => {
  if (id === '' || id === key) return null
  return key === '' && id === point ? null : id
}

const clientFailedOf = (lines: readonly PluginFailureLine[]) =>
  lines.map(({ point, key, id, moment, when, says }) => ({
    at: memberName({ point, key, id: clientSpotId(point, key, id) }),
    moment,
    when,
    says,
  }))

function clientToldExtras(one: ToldByClient['plugins'][number] | undefined) {
  if (one === undefined) return {}
  const notCarried = one.notCarried ?? one.elsewhere
  return {
    ...(one.refused !== undefined && { refused: one.refused }),
    ...(one.failures !== undefined &&
      one.failures.length > 0 && { failed: clientFailedOf(one.failures) }),
    ...(notCarried !== undefined && { notCarried }),
  }
}

function oneClientTold(client: string, one: ToldByClient['plugins'][number] | undefined) {
  const extras = clientToldExtras(one)
  if (one?.waiting !== undefined)
    return { client, state: 'waiting' as const, reason: one.waiting.join(', '), ...extras }
  return { client, state: one?.state ?? null, reason: one?.reason ?? null, ...extras }
}

/** A client tells of the version it loaded: only the version the tenant holds now counts. */
function toldOf(clients: readonly ToldByClient[], name: string, version: string) {
  return clients.map(({ client, plugins }) =>
    oneClientTold(
      client,
      plugins.find(each => each.name === name && `sha256:${each.version}` === version),
    ),
  )
}

function knownPortsOf(ports: PluginEffectPorts, tenant: string, clients: readonly ToldByClient[]) {
  const server = ports.serverPorts?.(tenant)
  const withPorts = clients.filter(each => each.ports !== undefined)
  const client =
    withPorts.length === 0
      ? undefined
      : [...new Set(withPorts.flatMap(each => each.ports!.map(port => port.key)))]
  if (server === undefined && client === undefined) return undefined
  return { ...(server !== undefined && { server }), ...(client !== undefined && { client }) }
}

function impactOptionalsOf(
  ports: PluginEffectPorts,
  tenant: string,
  clients: readonly ToldByClient[],
  files: readonly string[] | undefined,
) {
  const knownPorts = knownPortsOf(ports, tenant, clients)
  const knownProtocols = ports.serverProtocols?.(tenant)
  return {
    ...(files !== undefined && { files }),
    ...(knownPorts !== undefined && { knownPorts }),
    ...(knownProtocols !== undefined && { knownProtocols }),
    ...(ports.lockedBy !== undefined && {
      lockedBy: (point: string, key: string, id: string) =>
        ports.lockedBy?.(tenant, point, key, id),
    }),
  }
}

export function pluginEffect(ports: PluginEffectPorts): CategoryEffect {
  return {
    impact: {
      async of({ tenant, capability, change, content }) {
        const holding = await ports.listed(tenant)
        if (holding.kind !== 'read') return UNREAD
        const mine = holding.plugins.find(
          each => each.name === capability.name && each.category === capability.category,
        )
        const written =
          content === undefined
            ? mine && { manifest: mine.manifest, unread: [], large: [] }
            : await manifestIn(content)
        if (written === undefined) return notHeld(capability.name)
        if (typeof written === 'string') return { kind: 'unavailable', reason: written }
        const { manifest, unread, large, files } = written
        const clients = (await ports.clients(tenant)) ?? []
        const told = pluginImpact({
          name: capability.name,
          change,
          manifest,
          held: sameLayer(manifest, capability.name, holding.plugins),
          points: [...ports.serverPoints(tenant), ...clientPoints(clients)],
          unknownSides: clients.length === 0 ? ['client'] : [],
          serverLoads: (await ports.server(tenant)) !== null,
          ...impactOptionalsOf(ports, tenant, clients, files),
        })
        const advice = joined([
          unreadAdvice(unread),
          told.advice,
          wornAdvice(manifest),
          largeAdvice(large),
          personStepsAdvice(manifest, change, ports.consents?.(manifest)),
        ])
        return { kind: 'changes', ...told, advice }
      },
    },
    placement: {
      async of({ tenant, capability }) {
        const holding = await ports.listed(tenant)
        if (holding.kind !== 'read') return UNREAD
        const mine = holding.plugins.find(
          each => each.name === capability.name && each.category === capability.category,
        )
        if (mine === undefined) return notHeld(capability.name)
        const clients = await ports.clients(tenant)
        const server = await ports.server(tenant)
        const loaded = server === null ? null : serverTold(server, mine.name, mine.held.version)
        const failures = ports.failures?.(tenant, mine.name)
        const told = pluginPlacement({
          ...(failures !== undefined && { failures }),
          name: mine.name,
          manifest: mine.manifest,
          enabled: mine.enabled,
          held: sameLayer(mine.manifest, mine.name, holding.plugins),
          clients: clients === undefined ? null : toldOf(clients, mine.name, mine.held.version),
          server: mine.official ? INSTALLED_WHOLE : loaded,
          points: [
            ...ports.serverPoints(tenant),
            ...(clients === undefined ? [] : clientPoints(clients)),
          ],
        })
        const hosts = mine.manifest.server?.outbound?.hosts ?? []
        const advice = joined([told.advice, wornAdvice(mine.manifest)])
        return { kind: 'placed', ...told, advice, ...(hosts.length > 0 && { reaches: hosts }) }
      },
    },
  }
}
