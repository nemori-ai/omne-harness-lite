import { writeJsonText, type JsonEntry, type JsonValue } from '@omne-harness/json-text'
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
  attributeValueSchema,
  standingItemsSchema,
  type Attributes,
  type Demand,
  type EventTypeName,
  type Filter,
  type SourceDeclaration,
  type SourceName,
  type StandingItem,
} from '@omne-harness/notification-contract'
import type { SourceEvent, SourceSendAnswer } from '../notification/source-send.ts'
import { down, stepOf, type Cause } from './reconcile.ts'
import {
  GAP,
  SOURCE_DOWN,
  attributesOf,
  offered,
  sourceNameOf,
  sourceOf,
  typeNameOf,
} from './sources.ts'

export type SentEvent = SourceEvent & Readonly<{ attributes?: Attributes }>

/** What the adapter reaches: MCP as the tenant's own adapter, Notification as the source, and a clock. Every tenant is its text. */
export type AdapterPorts = Readonly<{
  endpoints(tenant: string): Promise<readonly EndpointRef[] | 'unknown'>
  /** `none`: the endpoint offers no events, has not been asked, or cannot be used now. */
  eventTypes(tenant: string, ref: EndpointRef): Promise<readonly EventType[] | 'none' | 'unknown'>
  owns(tenant: string): Promise<boolean>
  subscriptions(tenant: string, ref: EndpointRef): Promise<readonly SubscriptionView[] | 'unknown'>
  subscribe(
    tenant: string,
    ref: EndpointRef,
    name: string,
    args: JsonValue,
  ): Promise<SubscriptionView | 'failed'>
  unsubscribe(tenant: string, ref: EndpointRef, name: string, args: JsonValue): Promise<void>
  demand(
    tenant: string,
    source: SourceName,
    types: readonly EventTypeName[],
  ): Promise<Demand | 'unavailable'>
  place(tenant: string, declaration: SourceDeclaration): () => void
  send(event: SentEvent): Promise<SourceSendAnswer>
  tenantText(ref: SubscriptionRef): string | null
  troubled(tenant: string): void
  now(): string
  /** Calls back once at the moment or later; the answer cancels. */
  at(moment: string, run: () => void): () => void
  warn(line: string): void
}>

type Unit = {
  arguments: JsonValue
  wanted: boolean
  mine: boolean
  state: SubscriptionState | null
  reason: string | null
  triedAt: number
  misses: number
}
type Kind = {
  name: string
  attributes: readonly string[]
  units: Map<string, Unit>
  downSince: string | null
  gapSince: string | null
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
const STRENGTH: readonly Cause[] = ['quiet', 'elsewhere', 'endpoint', 'start']
const stronger = (a: Cause | null, b: Cause): Cause =>
  a !== null && STRENGTH.indexOf(a) > STRENGTH.indexOf(b) ? a : b
const NO_ARGUMENTS: JsonValue = { kind: 'object', entries: [] }
const PLAIN = subscriptionArgumentsText(NO_ARGUMENTS)
const clip = (text: string, max: number): string => Array.from(text).slice(0, max).join('')
const newKind = (name: string): Kind => ({
  name,
  attributes: [],
  units: new Map(),
  downSince: null,
  gapSince: null,
})
const newUnit = (args: JsonValue): Unit => ({
  arguments: args,
  wanted: false,
  mine: false,
  state: null,
  reason: null,
  triedAt: 0,
  misses: 0,
})

function argumentsOf(filter: Filter): readonly JsonValue[] {
  let rows: JsonEntry[][] = [[]]
  for (const name of Object.keys(filter).sort()) {
    const condition = filter[name]!
    const values = 'equals' in condition ? [condition.equals] : [...new Set(condition.in)]
    rows = rows.flatMap(row =>
      values.map(value => [...row, { key: name, value: { kind: 'string', value } } as const]),
    )
  }
  return rows.map(entries => ({ kind: 'object', entries }))
}

function argumentsWanted(type: EventTypeName, demand: Demand): Map<string, JsonValue> {
  const wanted = new Map<string, JsonValue>()
  if (!demand.wanted.includes(type)) return wanted
  const side = demand.sourceSide?.find(each => each.type === type)
  const filters = side === undefined || side.unfiltered ? [] : side.filters
  if (filters.length === 0) wanted.set(PLAIN, NO_ARGUMENTS)
  for (const args of filters.flatMap(argumentsOf)) wanted.set(subscriptionArgumentsText(args), args)
  return wanted
}

function attributesIn(data: JsonValue, names: readonly string[]): Attributes {
  const found: Record<string, string> = {}
  for (const { key, value } of data.kind === 'object' ? data.entries : [])
    if (names.includes(key) && !(key in found) && value.kind === 'string')
      if (attributeValueSchema.safeParse(value.value).success) found[key] = value.value
  return found
}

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

function kindsOf(types: readonly EventType[], before: Source | undefined) {
  const kinds = new Map<EventTypeName, Kind>()
  for (const type of offered(types)) {
    const key = typeNameOf(type.name)
    const kind = before?.kinds.get(key) ?? newKind(type.name)
    kind.attributes = attributesOf(type).map(each => each.name)
    kinds.set(key, kind)
  }
  return kinds
}

async function shapeSource(
  w: World,
  tenant: string,
  state: Tenant,
  ref: EndpointRef,
): Promise<'absent' | 'same' | 'changed'> {
  const types = await w.ports.eventTypes(tenant, ref)
  if (types === 'unknown') return 'same'
  if (types === 'none' || offered(types).length === 0) return 'absent'
  const name = sourceNameOf(ref)
  const declaration = sourceOf(ref, types)
  const text = JSON.stringify(declaration)
  const before = state.sources.get(name)
  const kinds = kindsOf(types, before)
  if (before?.shape === text) {
    before.kinds = kinds
    return 'same'
  }
  before?.withdraw()
  state.sources.set(name, {
    ref,
    shape: text,
    withdraw: w.ports.place(tenant, declaration),
    kinds,
  })
  return 'changed'
}

async function shape(w: World, tenant: string, state: Tenant): Promise<false | 'same' | 'changed'> {
  const endpoints = await w.ports.endpoints(tenant)
  if (endpoints === 'unknown') return false
  let changed = false
  const seen = new Set<SourceName>()
  for (const ref of endpoints) {
    const placed = await shapeSource(w, tenant, state, ref)
    if (placed !== 'absent') seen.add(sourceNameOf(ref))
    if (placed === 'changed') changed = true
  }
  for (const [name, source] of state.sources) {
    if (seen.has(name)) continue
    source.withdraw()
    changed = true
    state.sources.delete(name)
  }
  return changed ? 'changed' : 'same'
}

async function settle(
  w: World,
  tenant: string,
  [ref, name]: readonly [EndpointRef, string],
  unit: Unit,
  cause: Cause,
): Promise<void> {
  const step = stepOf(unit, cause)
  if (step === 'keep') return
  if (step !== 'subscribe') {
    await w.ports.unsubscribe(tenant, ref, name, unit.arguments)
    Object.assign(unit, { mine: false, state: null, reason: null })
  }
  if (step === 'unsubscribe') return
  unit.triedAt = Date.parse(w.ports.now())
  unit.misses += 1
  const view = await w.ports.subscribe(tenant, ref, name, unit.arguments)
  if (view === 'failed') return void Object.assign(unit, { mine: false, state: null })
  Object.assign(unit, { mine: true, state: view.state, reason: view.reason, misses: 0 })
  if (step === 'subscribe' && view.state === 'terminated' && cause !== 'quiet')
    await settle(w, tenant, [ref, name], unit, cause)
}

async function settleKind(
  w: World,
  tenant: string,
  [source, ref, kind, views]: readonly [SourceName, EndpointRef, Kind, readonly SubscriptionView[]],
  wantedArgs: ReadonlyMap<string, JsonValue>,
  cause: Cause,
): Promise<void> {
  const known = new Map<string, JsonValue>(cause === 'start' ? [[PLAIN, NO_ARGUMENTS]] : [])
  const textOf = (view: SubscriptionView) => subscriptionArgumentsText(view.arguments)
  for (const view of views.filter(each => each.name === kind.name))
    if (cause === 'start') known.set(textOf(view), view.arguments)
  for (const [key, unit] of kind.units) known.set(key, unit.arguments)
  for (const [key, args] of wantedArgs) known.set(key, args)
  const now = Date.parse(w.ports.now())
  for (const key of [...known.keys()].sort()) {
    const unit = kind.units.get(key) ?? newUnit(known.get(key)!)
    const view = views.find(each => each.name === kind.name && textOf(each) === key)
    const wanted = wantedArgs.has(key)
    const flipped = wanted !== unit.wanted
    const cool = now - unit.triedAt < RETRY_MS
    Object.assign(unit, { wanted, state: view?.state ?? null, reason: view?.reason ?? null })
    const own: Cause = flipped ? 'demand' : cause !== 'quiet' && cool ? 'quiet' : cause
    // A try that fails is told as a change of the endpoint: what could not be subscribed waits for its moment.
    if (!flipped && now < (againAt(unit) ?? now)) continue
    await settle(w, tenant, [ref, kind.name], unit, own).catch(() => {
      w.ports.warn(
        `tenant ${tenant}: ${source} ${kind.name} ${key}: MCP threw; looked at again later`,
      )
    })
    if (unit.wanted || unit.mine) kind.units.set(key, unit)
    else kind.units.delete(key)
  }
}

/** When what somebody wants and could not be subscribed is asked for again. */
const againAt = ({ wanted, misses, triedAt }: Unit): number | null =>
  wanted && misses > 0 ? triedAt + Math.min(AGAIN_MS * 2 ** (misses - 1), RETRY_MS) : null

const retryOf = (kind: Kind): string | null =>
  [...kind.units.values()]
    .flatMap(unit => againAt(unit) ?? [])
    .map(at => new Date(at).toISOString())
    .reduce<string | null>(sooner, null)

function letGo(state: Tenant): void {
  for (const source of state.sources.values())
    for (const kind of source.kinds.values()) kind.units.clear()
}

function causeOf(known: boolean, asked: Cause, shaped: false | 'same' | 'changed'): Cause {
  if (!known) return 'start'
  if (asked !== 'elsewhere') return asked
  return shaped === 'changed' ? 'endpoint' : 'quiet'
}

function mark(
  w: World,
  tenant: string,
  [name, type, kind]: readonly [SourceName, EventTypeName, Kind],
) {
  const units = [...kind.units.values()]
  const mine = units.some(unit => unit.mine)
  const key = gapKey(tenant, name, type)
  kind.gapSince = mine ? (w.lost.get(key) ?? kind.gapSince) : null
  if (!mine) w.lost.delete(key)
  const wasDown = kind.downSince !== null
  kind.downSince = units.some(down) ? (kind.downSince ?? w.ports.now()) : null
  if (wasDown !== (kind.downSince !== null)) w.ports.troubled(tenant)
}

async function settleSource(
  w: World,
  tenant: string,
  [name, source]: readonly [SourceName, Source],
  cause: Cause,
): Promise<'unread' | Readonly<{ changesAt: string | null }>> {
  const demand = await w.ports.demand(tenant, name, [...source.kinds.keys()])
  const views = await w.ports.subscriptions(tenant, source.ref)
  if (demand === 'unavailable' || views === 'unknown') return 'unread'
  let changesAt = demand.changesAt
  for (const [type, kind] of source.kinds) {
    const wanted = argumentsWanted(type, demand)
    await settleKind(w, tenant, [name, source.ref, kind, views], wanted, cause)
    mark(w, tenant, [name, type, kind])
    changesAt = sooner(changesAt, retryOf(kind))
  }
  return { changesAt }
}

const sooner = (a: string | null, b: string | null): string | null =>
  a === null || (b !== null && b < a) ? b : a

function again(
  w: World,
  tenant: string,
  state: Tenant,
  { whole, next }: Readonly<{ whole: boolean; next: string | null }>,
): void {
  state.misses = whole ? 0 : state.misses + 1
  const later = Date.parse(w.ports.now()) + Math.min(AGAIN_MS * 2 ** state.misses, AGAIN_MAX_MS)
  state.timer?.()
  const moment = whole ? next : new Date(later).toISOString()
  state.timer = moment === null ? null : w.ports.at(moment, () => void w.look(tenant, 'quiet'))
}

async function once(w: World, tenant: string, state: Tenant, asked: Cause): Promise<void> {
  const shaped = state.known && asked === 'quiet' ? 'same' : await shape(w, tenant, state)
  const mine = await w.ports.owns(tenant).catch(() => false)
  if (!mine) letGo(state)
  const cause = causeOf(state.known, asked, shaped)
  let whole = shaped !== false
  let next: string | null = null
  for (const each of whole && mine ? state.sources : []) {
    const settled = await settleSource(w, tenant, each, cause)
    if (settled === 'unread') whole = false
    else next = sooner(next, settled.changesAt)
  }
  state.known = mine && (state.known || whole)
  again(w, tenant, state, { whole, next })
}

const kindOf = (w: World, tenant: string, ref: SubscriptionRef) => {
  const source = sourceNameOf({ name: ref.endpoint, holding: ref.holding })
  const type = typeNameOf(ref.name)
  return { source, type, kind: w.tenants.get(tenant)?.sources.get(source)?.kinds.get(type) }
}
const ours = (w: World, ref: SubscriptionRef): boolean => ref.subscribers.includes(w.subscriber)

function consumerOf(w: World): EventConsumer {
  return {
    async deliver(ref, events): Promise<ConsumerAnswer> {
      const tenant = w.ports.tenantText(ref)
      if (tenant === null || !ours(w, ref)) return 'accepted'
      const { source, type, kind } = kindOf(w, tenant, ref)
      if (kind?.units.get(ref.arguments) === undefined)
        return w.tenants.get(tenant)?.known === true ? 'accepted' : 'not-now'
      for (const event of events) {
        const at = Number.isNaN(Date.parse(event.timestamp)) ? w.ports.now() : event.timestamp
        const attributes = attributesIn(event.data, kind.attributes)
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
          ...(Object.keys(attributes).length === 0 ? {} : { attributes }),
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
          title: `${ref.name} 的「${kind.name}」断了：${whyDown([...kind.units.values()].find(down))}`,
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

function whyDown(unit: Unit | undefined): string {
  if (unit === undefined || !unit.mine || unit.state === null) return '订不上'
  if (unit.state === 'waiting') return '在等连接'
  return ENDED[unit.reason ?? ''] ?? '对端终止了订阅'
}
