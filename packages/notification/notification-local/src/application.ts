import {
  type ChannelContribution,
  type ChannelName,
  type NotificationCatalog,
  type NotificationChangeFeed,
  type NotificationDestinations,
  type NotificationInbox,
  type NotificationSending,
  type NotificationSubscriptions,
  type SourceDeclaration,
  type StandingRead,
  type StrategyKind,
  type TenantId,
  tieredKind,
  TIERED_KIND,
} from '@omne-harness/notification-contract'
import {
  createCatalog,
  createChannelRegistry,
  createDelivery,
  createDestinations,
  createInbox,
  createSending,
  createSourceRegistry,
  createStrategyRegistry,
  createSubscriptions,
  type Clock,
  type NotificationAuthority,
  type NotificationChannels,
  type NotificationSources,
  type NotificationStrategies,
  type StandingItems,
  type SubscriptionCreators,
} from '@omne-harness/notification'
import { createChanges, inAppChannel, observed } from './changes.ts'
import { createWakeUps, type Timers } from './hints.ts'
import { parsePolicy } from './policy.ts'
import { AGENT_POSTS, blockedItems, NOTIFICATION_SYSTEM, unavailableItems } from './sources.ts'
import { createSqlNotificationStore, type NotificationSqlOptions } from './storage/store.ts'

export type NotificationLocalOptions = Readonly<{
  /** Parsed against the policy schema. A missing or invalid value refuses to load. */
  policy: unknown
  sql: NotificationSqlOptions &
    Readonly<{
      /** Every tenant that may hold notifications now. Null: not known now, so nothing is scanned. */
      tenants(): Promise<readonly TenantId[] | null>
    }>
  ports: Readonly<{
    authority: NotificationAuthority
    creators: SubscriptionCreators
    standing: StandingItems
    zone?: (tenant: TenantId) => Promise<string | null>
  }>
  clock: Clock
  timers: Timers
  report?: (error: unknown) => void
  registry?: Readonly<{
    sources: NotificationSources
    channels: NotificationChannels
    strategies?: NotificationStrategies
    put(own: Own): () => unknown
  }>
}>

export type Own = Readonly<{
  sources: readonly SourceDeclaration[]
  channels: readonly ChannelContribution[]
  strategies: readonly (readonly [string, StrategyKind])[]
}>

export type NotificationFaces = Readonly<{
  sending: NotificationSending
  inbox: NotificationInbox
  subscriptions: NotificationSubscriptions
  destinations: NotificationDestinations
  catalog: NotificationCatalog
}>

export type NotificationLocalApplication = NotificationFaces &
  Readonly<{
    sources: NotificationSources
    channels: NotificationChannels
    catalogChanged(): void
    changes: NotificationChangeFeed
    /** The standing items this group publishes about itself for one tenant: its blocked destinations and the kinds that failed. */
    blocked(tenant: TenantId): Promise<StandingRead>
    look(tenant: TenantId): void
    /** Does what is due for every tenant. Runs at start and on an interval, so a lost wake-up is made up. */
    scan(): Promise<void>
    /** Stops admitting, lets what is in flight end, then withdraws its registrations and timers. Facts stay. */
    close(): Promise<void>
  }>

const STOPPED = { kind: 'basis-unavailable' } as const

function standalone(
  own: Own,
  changed: () => void,
): Readonly<{
  sources: NotificationSources
  channels: NotificationChannels
  strategies: NotificationStrategies
  withdraw: readonly (() => unknown)[]
}> {
  const sources = createSourceRegistry(changed)
  const channels = createChannelRegistry(changed)
  const strategies = createStrategyRegistry()
  const withdraw = [
    ...own.sources.map(source => sources.register(source)),
    ...own.channels.map(channel => channels.register(channel)),
    ...own.strategies.map(([name, kind]) => strategies.register(name, kind)),
  ]
  return { sources, channels, strategies, withdraw }
}

function createLifetime() {
  const pending = new Set<Promise<unknown>>()
  let stopping = false
  return {
    get stopping() {
      return stopping
    },
    track<T>(work: Promise<T>): Promise<T> {
      pending.add(work)
      const done = () => void pending.delete(work)
      work.then(done, done)
      return work
    },
    async drain(): Promise<void> {
      stopping = true
      await Promise.allSettled(pending)
    },
  }
}

/** Wraps every operation of a face: it answers basis-unavailable once the stop began, and is counted while it runs. */
function guarded<F extends object>(face: F, lifetime: ReturnType<typeof createLifetime>): F {
  const wrapped: Record<string, unknown> = {}
  for (const [name, operation] of Object.entries(face)) {
    const run = operation as (...args: unknown[]) => Promise<unknown>
    wrapped[name] = (...args: unknown[]) =>
      lifetime.stopping ? Promise.resolve(STOPPED) : lifetime.track(run(...args))
  }
  return wrapped as F
}

export async function createNotificationLocalApplication(
  options: NotificationLocalOptions,
): Promise<NotificationLocalApplication> {
  const policy = parsePolicy(options.policy)
  const { clock } = options
  const report = options.report ?? (() => {})
  const { authority, creators, standing } = options.ports
  const defaults = policy.recipients
  const changes = createChanges(report)
  const store = observed(createSqlNotificationStore(options.sql), changes)
  const catalogChanged = () => changes.emit({ kind: 'catalog' })
  const own: Own = {
    sources: [AGENT_POSTS, NOTIFICATION_SYSTEM],
    channels: [inAppChannel(changes)],
    strategies: [[TIERED_KIND, tieredKind]],
  }
  const held = options.registry === undefined ? standalone(own, catalogChanged) : undefined
  const { sources, channels, strategies } = options.registry ?? held!
  const lifetime = createLifetime()

  const advance = (tenant: TenantId) => {
    if (!lifetime.stopping) lifetime.track(delivery.advance(tenant)).catch(report)
  }
  const hints = createWakeUps(options.timers, advance)
  const delivery = createDelivery({
    store,
    channels,
    sources,
    authority,
    standing,
    clock,
    hints,
    defaults,
    ...(strategies === undefined ? {} : { strategies }),
    ...(options.ports.zone === undefined ? {} : { zoneOf: options.ports.zone }),
    config: {
      listLimit: policy.listLimit,
      retry: policy.retry,
      deliverTimeoutMs: policy.deliverTimeoutMs,
      defaultBeatMinutes: policy.beat.defaultMinutes,
    },
  })

  const withdraw = held?.withdraw ?? [options.registry!.put(own)]

  async function scan(): Promise<void> {
    const tenants = await options.sql.tenants()
    if (tenants === null) return
    await Promise.all(tenants.map(tenant => lifetime.track(delivery.advance(tenant))))
  }
  let cancelPeriodic = (): void => {}
  const schedule = () => {
    cancelPeriodic = options.timers.after(policy.scanIntervalMs, () => {
      if (lifetime.stopping) return
      lifetime.track(scan()).catch(report)
      schedule()
    })
  }

  const limits = { bodyLength: policy.bodyLength, causalDepth: policy.causalDepth }
  const beatRange = { min: policy.beat.minMinutes, max: policy.beat.maxMinutes }
  const faces: NotificationFaces = {
    sending: createSending({
      authority,
      store,
      sources,
      clock,
      limits,
      defaults,
      accepted: advance,
    }),
    inbox: createInbox({
      authority,
      store,
      standing,
      sources,
      clock,
      pageLimit: policy.pageLimit,
      changed: advance,
    }),
    subscriptions: createSubscriptions({
      authority,
      store,
      sources,
      creators,
      clock,
      defaults,
      beatRange,
      defaultBeatMinutes: policy.beat.defaultMinutes,
      changed: advance,
      ...(strategies === undefined ? {} : { strategies }),
    }),
    destinations: createDestinations({ authority, store, channels, defaults }),
    catalog: createCatalog({ authority, sources, channels }),
  }

  let closing: Promise<void> | undefined
  await scan()
  schedule()
  return {
    sending: guarded(faces.sending, lifetime),
    inbox: guarded(faces.inbox, lifetime),
    subscriptions: guarded(faces.subscriptions, lifetime),
    destinations: guarded(faces.destinations, lifetime),
    catalog: guarded(faces.catalog, lifetime),
    sources,
    channels,
    catalogChanged,
    look: advance,
    changes: { subscribe: changes.subscribe },
    async blocked(tenant) {
      const state = await store.delivery(tenant, clock.now())
      if (state.kind === 'unavailable') return { kind: 'unknown' }
      const { destinations, failures } = state.value
      const label = (name: string) => {
        const found = channels.lookup(name as ChannelName, tenant)
        return found.kind === 'registered' ? found.channel.label : undefined
      }
      const title = (kind: string) => {
        const found = strategies?.lookup(kind, tenant)
        return found?.kind === 'registered' ? found.strategy.title : undefined
      }
      return {
        kind: 'ok',
        items: [...blockedItems(destinations, label), ...unavailableItems(failures, title)],
      }
    },
    scan,
    close() {
      closing ??= (async () => {
        await lifetime.drain()
        cancelPeriodic()
        hints.stop()
        for (const undo of [...withdraw].reverse()) undo()
        changes.close()
      })()
      return closing
    },
  }
}
