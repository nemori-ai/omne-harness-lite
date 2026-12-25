import {
  type ChannelContribution,
  type ChannelName,
  type NotificationCatalog,
  type NotificationChangeFeed,
  type NotificationDemand,
  type NotificationDestinations,
  type NotificationInbox,
  type NotificationSending,
  type NotificationSubscriptions,
  type SourceDeclaration,
  type Instant,
  type StandingRead,
  type StrategyKind,
  type TenantId,
  tieredKind,
  TIERED_KIND,
} from '@omne-harness/notification-contract'
import {
  createCatalog,
  createDemand,
  createChannelRegistry,
  createDelivery,
  createDestinations,
  createInbox,
  createSending,
  createSourceRegistry,
  createStrategyRegistry,
  createSubscriptions,
  createPullHost,
  PULL_TIMEOUT_MS,
  type PullHost,
  type PullHostDependencies,
  type Clock,
  type NotificationAuthority,
  type NotificationChannels,
  type NotificationSources,
  type NotificationStrategies,
  type StandingItems,
  type SubscriptionCreators,
} from '@omne-harness/notification'
import { createChanges, inAppChannel, observed } from './changes.ts'
import { createWakeUps, type Timers, type WakeUps } from './hints.ts'
import { createPasses, wakingOnDestination } from './passes.ts'
import { parsePolicy } from './policy.ts'
import { withReferences, type References } from './references.ts'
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
    references?: References
    zone?: (tenant: TenantId) => Promise<string | null>
    principal?: unknown
    owns?: (tenant: TenantId) => Promise<boolean>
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
    demand: NotificationDemand
    /** The standing items this group publishes about itself for one tenant: its blocked destinations and the kinds that failed. */
    blocked(tenant: TenantId): Promise<StandingRead>
    pullTroubles(tenant: TenantId): Promise<StandingRead>
    look(tenant: TenantId): void
    standingChanged(tenant?: TenantId): void
    /** Does what is due for every tenant. Runs at start, so what was due before a restart is done. */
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

function createTurns(
  timers: Timers,
  lifetime: ReturnType<typeof createLifetime>,
  report: (error: unknown) => void,
  work: Readonly<{
    pull(tenant: TenantId): Promise<Readonly<{ at: Instant | null }> | null>
    deliver(tenant: TenantId): Promise<unknown>
  }>,
): Readonly<{
  hints: WakeUps
  look(tenant: TenantId): void
  advance(tenant: TenantId): void
  wake(tenant: TenantId): void
}> {
  const looked = new Set<TenantId>()
  const look = (tenant: TenantId) => {
    if (lifetime.stopping) return
    lifetime.track(work.pull(tenant)).then(ran => {
      if (ran === null) return
      looked.add(tenant)
      if (ran.at !== null) hints.wakeAt(tenant, ran.at)
    }, report)
  }
  const deliver = (tenant: TenantId) => {
    if (!lifetime.stopping) lifetime.track(work.deliver(tenant)).catch(report)
  }
  const wake = (tenant: TenantId) => {
    look(tenant)
    deliver(tenant)
  }
  const hints = createWakeUps(timers, wake)
  const advance = (tenant: TenantId) => {
    deliver(tenant)
    if (!looked.has(tenant)) look(tenant)
  }
  return { hints, look, advance, wake }
}

function pullHostOf(
  parts: Pick<PullHostDependencies, 'demand' | 'store' | 'clock' | 'report'> &
    Readonly<{ sources: NotificationSources }>,
  sending: PullHostDependencies['sending'],
  ports: NotificationLocalOptions['ports'],
): PullHost {
  const { sources, ...rest } = parts
  return createPullHost({
    ...rest,
    sending,
    sources: tenant =>
      sources.list(tenant).flatMap(read => (read.kind === 'registered' ? [read.declaration] : [])),
    principal: ports.principal ?? null,
    timeoutMs: PULL_TIMEOUT_MS,
  })
}

function blockedOf(
  store: ReturnType<typeof createSqlNotificationStore>,
  clock: Clock,
  channels: NotificationChannels,
  strategies: NotificationStrategies | undefined,
): NotificationLocalApplication['blocked'] {
  return async tenant => {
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
  }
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

  const owns = options.ports.owns ?? (() => Promise.resolve(true))
  const again = () => ({ pull: look, deliver: advance })
  const passes = createPasses(options.timers, policy.retryIntervalMs, owns, again)
  const deliver = (tenant: TenantId) =>
    passes.run('deliver', tenant, () => delivery.advance(tenant))
  const { hints, look, advance, wake } = createTurns(options.timers, lifetime, report, {
    pull: tenant => passes.run('pull', tenant, async () => ({ at: await pulls.look(tenant) })),
    deliver,
  })
  const delivery = createDelivery({
    principal: options.ports.principal ?? null,
    store: passes.deliveryStore(store),
    channels,
    sources,
    authority,
    standing: passes.deliveryStanding(standing),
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
    for (const tenant of tenants) look(tenant)
    await Promise.all(tenants.map(tenant => lifetime.track(deliver(tenant))))
  }
  const destinationStore = wakingOnDestination(store, wake)
  const everyTenant = (run: (tenant: TenantId) => void) =>
    void options.sql.tenants().then(tenants => tenants?.forEach(run), report)
  const limits = { bodyLength: policy.bodyLength, causalDepth: policy.causalDepth }
  const beatRange = { min: policy.beat.minMinutes, max: policy.beat.maxMinutes }
  const kept: NotificationFaces = {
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
      changed: wake,
      ...(strategies === undefined ? {} : { strategies }),
    }),
    destinations: createDestinations({ authority, store: destinationStore, channels, defaults }),
    catalog: createCatalog({ authority, sources, channels }),
  }
  const { references } = options.ports
  const faces = references === undefined ? kept : withReferences(kept, references, sources)

  const demand = createDemand({ store, clock, sources })
  const pulling = { store: passes.pullStore(store), clock, sources }
  const pullParts = { ...pulling, demand: createDemand(pulling), report }
  const pulls = pullHostOf(pullParts, faces.sending, options.ports)
  let closing: Promise<void> | undefined
  await scan()
  return {
    sending: guarded(faces.sending, lifetime),
    inbox: guarded(faces.inbox, lifetime),
    subscriptions: guarded(faces.subscriptions, lifetime),
    destinations: guarded(faces.destinations, lifetime),
    catalog: guarded(faces.catalog, lifetime),
    sources,
    channels,
    catalogChanged() {
      catalogChanged()
      everyTenant(wake)
    },
    look: wake,
    standingChanged: tenant => (tenant === undefined ? everyTenant(advance) : advance(tenant)),
    changes: { subscribe: changes.subscribe },
    demand: {
      wanted: (tenant, source, types) =>
        lifetime.stopping
          ? Promise.resolve('unavailable' as const)
          : lifetime.track(demand.wanted(tenant, source, types)),
    },
    blocked: blockedOf(store, clock, channels, strategies),
    pullTroubles: tenant =>
      lifetime.stopping
        ? Promise.resolve({ kind: 'unknown' })
        : lifetime.track(pulls.troubles(tenant)),
    scan,
    close() {
      closing ??= (async () => {
        await lifetime.drain()
        passes.stop()
        hints.stop()
        for (const undo of [...withdraw].reverse()) undo()
        changes.close()
      })()
      return closing
    },
  }
}
