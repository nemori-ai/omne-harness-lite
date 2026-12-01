import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import {
  subscriptionArgumentsText,
  type EndpointRef,
  type EventType,
  type SubscriptionState,
  type SubscriptionView,
} from '@omne-harness/mcp-contract'
import type {
  ConsumerAnswer,
  EventConsumer,
  SubscriptionRef,
} from '@omne-harness/mcp-contract/provider'
import {
  standingItemsSchema,
  type Demand,
  type EventTypeName,
  type SourceDeclaration,
  type SourceName,
  type StandingItem,
} from '@omne-harness/notification-contract'
import type { SourceEvent, SourceSendAnswer } from '../notification/source-send.ts'
import { down, stepOf, type Cause } from './reconcile.ts'
import { GAP, SOURCE_DOWN, offered, sourceNameOf, sourceOf, typeNameOf } from './sources.ts'

/** What the adapter reaches: MCP as the tenant's own adapter, Notification as the source, and a clock. Every tenant is its text. */
export type AdapterPorts = Readonly<{
  endpoints(tenant: string): Promise<readonly EndpointRef[] | 'unknown'>
  /** `none`: the endpoint offers no events, has not been asked, or cannot be used now. */
  eventTypes(tenant: string, ref: EndpointRef): Promise<readonly EventType[] | 'none' | 'unknown'>
  subscriptions(tenant: string, ref: EndpointRef): Promise<readonly SubscriptionView[] | 'unknown'>
  subscribe(tenant: string, ref: EndpointRef, name: string): Promise<SubscriptionView | 'failed'>
  unsubscribe(tenant: string, ref: EndpointRef, name: string): Promise<void>
  demand(
    tenant: string,
    source: SourceName,
    types: readonly EventTypeName[],
  ): Promise<Demand | 'unavailable'>
  place(tenant: string, declaration: SourceDeclaration): () => void
  send(event: SourceEvent): Promise<SourceSendAnswer>
  tenantText(ref: SubscriptionRef): string | null
  now(): string
  /** Calls back once at the moment or later; the answer cancels. */
  at(moment: string, run: () => void): () => void
  warn(line: string): void
}>

type Kind = {
  name: string
  wanted: boolean
  mine: boolean
  state: SubscriptionState | null
  reason: string | null
  downSince: string | null
  gapSince: string | null
  triedAt: number
}
type Source = {
  ref: EndpointRef
  shape: string
  withdraw: () => void
  kinds: Map<EventTypeName, Kind>
}
type Tenant = {
  sources: Map<SourceName, Source>
  known: boolean
  waiting: Cause | null
  running: Promise<void> | null
  timer: (() => void) | null
  misses: number
}

const RETRY_MS = 60_000
const AGAIN_MS = 2_500
const AGAIN_MAX_MS = 300_000
const BODY_MAX = 4000
const STRENGTH: readonly Cause[] = ['quiet', 'endpoint', 'start']
const stronger = (a: Cause | null, b: Cause): Cause =>
  a !== null && STRENGTH.indexOf(a) > STRENGTH.indexOf(b) ? a : b
export const NO_ARGUMENTS: JsonValue = { kind: 'object', entries: [] }
const PLAIN = subscriptionArgumentsText(NO_ARGUMENTS)
const plain = (view: SubscriptionView): boolean =>
  subscriptionArgumentsText(view.arguments) === PLAIN
const clip = (text: string, max: number): string => Array.from(text).slice(0, max).join('')
const newKind = (name: string): Kind => ({
  name,
  wanted: false,
  mine: false,
  state: null,
  reason: null,
  downSince: null,
  gapSince: null,
  triedAt: 0,
})

export type McpNotificationAdapter = Readonly<{
  consumer: EventConsumer
  /** Looks at one tenant again, behind any look already going. */
  look(tenant: string, cause: Cause): Promise<void>
  /** The things wrong with the tenant's sources now; null until the tenant was looked at once. */
  troubles(tenant: string): readonly StandingItem[] | null
  stop(): void
}>

type World = Readonly<{
  ports: AdapterPorts
  subscriber: string
  tenants: Map<string, Tenant>
  lost: Map<string, string>
  look(tenant: string, cause: Cause): Promise<void>
}>

function tenantOf(w: World, tenant: string): Tenant {
  const known = w.tenants.get(tenant)
  if (known !== undefined) return known
  const made: Tenant = {
    sources: new Map(),
    known: false,
    waiting: null,
    running: null,
    timer: null,
    misses: 0,
  }
  w.tenants.set(tenant, made)
  return made
}
const gapKey = (tenant: string, source: SourceName, type: EventTypeName): string =>
  `${tenant}\n${source}\n${type}`

async function shape(w: World, tenant: string, state: Tenant): Promise<boolean> {
  const endpoints = await w.ports.endpoints(tenant)
  if (endpoints === 'unknown') return false
  const seen = new Set<SourceName>()
  for (const ref of endpoints) {
    const name = sourceNameOf(ref)
    const types = await w.ports.eventTypes(tenant, ref)
    if (types === 'unknown') {
      seen.add(name)
      continue
    }
    if (types === 'none' || offered(types).length === 0) continue
    seen.add(name)
    const declaration = sourceOf(ref, types)
    const text = JSON.stringify(declaration)
    const before = state.sources.get(name)
    const kinds = new Map<EventTypeName, Kind>()
    for (const type of offered(types)) {
      const key = typeNameOf(type.name)
      kinds.set(key, before?.kinds.get(key) ?? newKind(type.name))
    }
    if (before?.shape === text) {
      before.kinds = kinds
      continue
    }
    before?.withdraw()
    state.sources.set(name, {
      ref,
      shape: text,
      withdraw: w.ports.place(tenant, declaration),
      kinds,
    })
  }
  for (const [name, source] of state.sources) {
    if (seen.has(name)) continue
    source.withdraw()
    state.sources.delete(name)
  }
  return true
}

async function settle(
  w: World,
  tenant: string,
  source: Source,
  kind: Kind,
  cause: Cause,
): Promise<void> {
  const { ref } = source
  const step = stepOf(kind, cause)
  if (step === 'keep') return
  if (step !== 'subscribe') {
    await w.ports.unsubscribe(tenant, ref, kind.name)
    Object.assign(kind, { mine: false, state: null, reason: null, gapSince: null })
  }
  if (step === 'unsubscribe') return
  kind.triedAt = Date.parse(w.ports.now())
  const view = await w.ports.subscribe(tenant, ref, kind.name)
  if (view === 'failed') return void Object.assign(kind, { mine: false, state: null })
  Object.assign(kind, { mine: true, state: view.state, reason: view.reason })
  if (step === 'subscribe' && view.state === 'terminated' && cause !== 'quiet')
    await settle(w, tenant, source, kind, cause)
}

async function once(w: World, tenant: string, state: Tenant, asked: Cause): Promise<void> {
  const cause: Cause = state.known ? asked : 'start'
  let whole = cause === 'quiet' || (await shape(w, tenant, state))
  let next: string | null = null
  for (const [name, source] of whole ? state.sources : []) {
    const types = [...source.kinds.keys()]
    const demand = await w.ports.demand(tenant, name, types)
    const views = await w.ports.subscriptions(tenant, source.ref)
    if (demand === 'unavailable' || views === 'unknown') {
      whole = false
      continue
    }
    if (demand.changesAt !== null && (next === null || demand.changesAt < next))
      next = demand.changesAt
    const now = Date.parse(w.ports.now())
    for (const [type, kind] of source.kinds) {
      const view = views.find(each => each.name === kind.name && plain(each))
      const wanted = demand.wanted.includes(type)
      const flipped = wanted !== kind.wanted
      const cool = now - kind.triedAt < RETRY_MS
      Object.assign(kind, { wanted, state: view?.state ?? null, reason: view?.reason ?? null })
      const own: Cause = flipped ? 'demand' : cause !== 'quiet' && cool ? 'quiet' : cause
      await settle(w, tenant, source, kind, own).catch(() => {
        w.ports.warn(`tenant ${tenant}: ${name} ${kind.name}: MCP threw; looked at again later`)
      })
      const key = gapKey(tenant, name, type)
      kind.gapSince = kind.mine ? (w.lost.get(key) ?? kind.gapSince) : null
      if (!kind.mine) w.lost.delete(key)
      kind.downSince = down(kind) ? (kind.downSince ?? w.ports.now()) : null
    }
  }
  state.known = state.known || whole
  state.misses = whole ? 0 : state.misses + 1
  const again = Date.parse(w.ports.now()) + Math.min(AGAIN_MS * 2 ** state.misses, AGAIN_MAX_MS)
  state.timer?.()
  const moment = whole ? next : new Date(again).toISOString()
  state.timer = moment === null ? null : w.ports.at(moment, () => void w.look(tenant, 'quiet'))
}

const kindOf = (w: World, tenant: string, ref: SubscriptionRef) => {
  const source = sourceNameOf({ name: ref.endpoint, holding: ref.holding })
  const type = typeNameOf(ref.name)
  return { source, type, kind: w.tenants.get(tenant)?.sources.get(source)?.kinds.get(type) }
}
const ours = (w: World, ref: SubscriptionRef): boolean =>
  ref.subscribers.includes(w.subscriber) && ref.arguments === PLAIN

function consumerOf(w: World): EventConsumer {
  return {
    async deliver(ref, events): Promise<ConsumerAnswer> {
      const tenant = w.ports.tenantText(ref)
      if (tenant === null || !ours(w, ref)) return 'accepted'
      const { source, type, kind } = kindOf(w, tenant, ref)
      if (kind === undefined) return w.tenants.get(tenant)?.known === true ? 'accepted' : 'not-now'
      for (const event of events) {
        const at = Number.isNaN(Date.parse(event.timestamp)) ? w.ports.now() : event.timestamp
        const answer = await w.ports.send({
          tenant,
          source,
          eventId: event.eventId,
          type,
          subject: null,
          at: new Date(at).toISOString(),
          title: `${ref.endpoint}：${event.name}`,
          body: clip(writeJsonText(event.data), BODY_MAX),
          locator: { kind: 'extension', ref: `mcp:${ref.endpoint}` },
          named: [],
        })
        if (answer.kind === 'unavailable') return 'not-now'
        if (answer.kind === 'unknown') return 'unknown'
        if (answer.kind === 'refused')
          w.ports.warn(`tenant ${tenant}: ${source} ${event.name} was refused: ${answer.reason}`)
      }
      w.lost.delete(gapKey(tenant, source, type))
      kind.gapSince = null
      return 'accepted'
    },
    async report(ref, notice): Promise<ConsumerAnswer> {
      const tenant = w.ports.tenantText(ref)
      if (tenant === null || !ours(w, ref)) return 'accepted'
      const { source, type, kind } = kindOf(w, tenant, ref)
      if (notice.kind === 'gap') {
        const since = w.ports.now()
        w.lost.set(gapKey(tenant, source, type), since)
        if (kind !== undefined) kind.gapSince ??= since
      }
      void w.look(tenant, 'quiet')
      return 'accepted'
    },
  }
}

function troubles(w: World, tenant: string): readonly StandingItem[] | null {
  const state = w.tenants.get(tenant)
  if (state === undefined || !state.known) return null
  const items: unknown[] = []
  for (const [source, { ref, kinds }] of state.sources)
    for (const [type, kind] of kinds) {
      const about = {
        source,
        subject: kind.name,
        locator: { kind: 'extension', ref: `mcp:${ref.name}` },
      }
      if (kind.downSince !== null)
        items.push({
          ...about,
          id: `${source}/${type}/${SOURCE_DOWN}`,
          type: SOURCE_DOWN,
          title: `${ref.name} 的「${kind.name}」断了：${whyDown(kind)}`,
          since: kind.downSince,
        })
      if (kind.gapSince !== null)
        items.push({
          ...about,
          id: `${source}/${type}/${GAP}`,
          type: GAP,
          title: `${ref.name} 的「${kind.name}」可能漏了一段`,
          since: kind.gapSince,
        })
    }
  return standingItemsSchema.parse(items)
}

/** The subscriber the adapter is to MCP, and the one writer of what each tenant's endpoints are as sources. */
export function createMcpNotificationAdapter(
  ports: AdapterPorts,
  subscriber: string,
): McpNotificationAdapter {
  let stopped = false
  const w: World = { ports, subscriber, tenants: new Map(), lost: new Map(), look }
  function look(tenant: string, cause: Cause): Promise<void> {
    if (stopped) return Promise.resolve()
    const state = tenantOf(w, tenant)
    state.waiting = stronger(state.waiting, cause)
    state.running ??= (async () => {
      while (state.waiting !== null && !stopped) {
        const asked = state.waiting
        state.waiting = null
        await once(w, tenant, state, asked).catch(() => {
          ports.warn(`tenant ${tenant}: the sources of its endpoints were not looked at`)
        })
      }
      state.running = null
    })()
    return state.running
  }
  return {
    consumer: consumerOf(w),
    look,
    troubles: tenant => troubles(w, tenant),
    stop() {
      stopped = true
      for (const state of w.tenants.values()) {
        state.timer?.()
        for (const source of state.sources.values()) source.withdraw()
      }
      w.tenants.clear()
    },
  }
}

const ENDED: Readonly<Record<string, string>> = {
  refused: '对端拒绝了这条订阅',
  'type-gone': '对端不再有这一类事件',
  'schema-changed': '这一类事件的形状变了',
  unavailable: '这个接入点现在不能用',
}

function whyDown(kind: Kind): string {
  if (!kind.mine || kind.state === null) return '订不上'
  if (kind.state === 'waiting') return '在等连接'
  return ENDED[kind.reason ?? ''] ?? '对端终止了订阅'
}
