import { Service, type Context } from '@deepseek-ai/cordis'
import {
  declare,
  deployment,
  list,
  type Contract,
  type Entry,
  type Instance,
  type Scope,
} from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  admitSource,
  channelProblem,
  withPullStanding,
  holdChannel,
  sourceProblem,
  strategyProblem,
  type ChannelContribution,
  type ChannelLookup,
  type ChannelName,
  type NotificationCatalog,
  type NotificationChangeFeed,
  type NotificationDemand,
  type NotificationDestinations,
  type NotificationInbox,
  type NotificationSending,
  type NotificationSubscriptions,
  type SourceDeclaration,
  type SourceLookup,
  type SourceName,
  type StandingRead,
  type HostedStrategyKind,
  type StrategyKind,
  type StrategyLookup,
  type TenantId,
} from '@omne-harness/notification-contract'

/** @owner packages/notification/notification-cordis-contract */
export abstract class NotificationSendingService extends Service implements NotificationSending {
  static readonly provide = 'notificationSending'

  constructor(ctx: Context) {
    super(ctx, NotificationSendingService.provide)
  }

  abstract readonly send: NotificationSending['send']
  abstract readonly querySend: NotificationSending['querySend']
  abstract readonly closeScope: NotificationSending['closeScope']
  abstract readonly prune: NotificationSending['prune']
}
export const notificationSendingKey = NotificationSendingService.provide

/** @owner packages/notification/notification-cordis-contract */
export abstract class NotificationInboxService extends Service implements NotificationInbox {
  static readonly provide = 'notificationInbox'

  constructor(ctx: Context) {
    super(ctx, NotificationInboxService.provide)
  }

  abstract readonly list: NotificationInbox['list']
  abstract readonly standing: NotificationInbox['standing']
  abstract readonly read: NotificationInbox['read']
  abstract readonly mark: NotificationInbox['mark']
  abstract readonly snooze: NotificationInbox['snooze']
}
export const notificationInboxKey = NotificationInboxService.provide

/** @owner packages/notification/notification-cordis-contract */
export abstract class NotificationSubscriptionsService
  extends Service
  implements NotificationSubscriptions
{
  static readonly provide = 'notificationSubscriptions'

  constructor(ctx: Context) {
    super(ctx, NotificationSubscriptionsService.provide)
  }

  abstract readonly set: NotificationSubscriptions['set']
  abstract readonly remove: NotificationSubscriptions['remove']
  abstract readonly list: NotificationSubscriptions['list']
  abstract readonly listTenant: NotificationSubscriptions['listTenant']
  abstract readonly beat: NotificationSubscriptions['beat']
  abstract readonly setBeat: NotificationSubscriptions['setBeat']
  abstract readonly strategy: NotificationSubscriptions['strategy']
  abstract readonly setStrategy: NotificationSubscriptions['setStrategy']
  abstract readonly setFocus: NotificationSubscriptions['setFocus']
  abstract readonly setCeiling: NotificationSubscriptions['setCeiling']
}
export const notificationSubscriptionsKey = NotificationSubscriptionsService.provide

/** @owner packages/notification/notification-cordis-contract */
export abstract class NotificationDestinationsService
  extends Service
  implements NotificationDestinations
{
  static readonly provide = 'notificationDestinations'

  constructor(ctx: Context) {
    super(ctx, NotificationDestinationsService.provide)
  }

  abstract readonly add: NotificationDestinations['add']
  abstract readonly change: NotificationDestinations['change']
  abstract readonly remove: NotificationDestinations['remove']
  abstract readonly list: NotificationDestinations['list']
}
export const notificationDestinationsKey = NotificationDestinationsService.provide

/** @owner packages/notification/notification-cordis-contract */
export abstract class NotificationCatalogService extends Service implements NotificationCatalog {
  static readonly provide = 'notificationCatalog'

  constructor(ctx: Context) {
    super(ctx, NotificationCatalogService.provide)
  }

  abstract readonly sources: NotificationCatalog['sources']
  abstract readonly channels: NotificationCatalog['channels']
}
export const notificationCatalogKey = NotificationCatalogService.provide

/** The point on the server's tree where a source is declared; its keys are public. */
export const NOTIFICATION_SOURCES_POINT = 'notification.sources'

export const NOTIFICATION_CHANNELS_POINT = 'notification.channels'

export const SOURCE_EXAMPLE = [
  '{"point":"notification.sources","key":"notes.reminders","module":"source.js","export":"source"}',
  'source.js:',
  'export function source() {',
  '  return {',
  '    name: "notes.reminders",',
  '    label: "Notes",',
  '    types: [{',
  '      name: "due",',
  '      label: "A note is due",',
  '      description: "A note the person asked to be reminded of is due.",',
  '      kind: { kind: "event" },',
  '      subject: { presence: "optional", hint: "the title of the note" },',
  '      subscribable: ["person"],',
  '      nameable: [],',
  '      defaults: { person: "strong", agent: "off" },',
  '      external: false,',
  '    }],',
  '    pullEveryMs: 60000,',
  '    pull: async ({ cursor }) => ({ events: [], cursor }),',
  '  }',
  '}',
].join('\n')

export const SOURCES_CALLER = Object.freeze({ argument: 0, field: 'principal' })

export const CHANNELS_CALLER = Object.freeze({ argument: 0, field: 'principal' })

export const CHANNEL_EXAMPLE = [
  '{"point":"notification.channels","key":"notes-log","module":"channel.js","export":"channel"}',
  'channel.js:',
  'export function channel() {',
  '  return {',
  '    name: "notes-log",',
  '    label: "Notes log",',
  '    address: { hint: "a name for the log", accepts: address => address.length > 0 },',
  '    leavesSystem: false,',
  '    defaultMinIntervalMs: 0,',
  '    deliver: async ({ unit }) => {',
  '      const entries = unit.body.kind === "single" ? [unit.body.entry] : (unit.body.listed ?? [])',
  '      const titles = entries.map(each => each.title)',
  '      return titles.length >= 0 ? { kind: "delivered" } : { kind: "failed", reason: "empty", retryable: false }',
  '    },',
  '  }',
  '}',
].join('\n')

const sourcesContract: Contract = Object.freeze({
  name: NOTIFICATION_SOURCES_POINT,
  title: '通知来源',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the source',
  gives:
    'when pull is called: the principal it acts as, the tenant and the cursor its last pull gave back (null the first time); it answers the events since then, oldest first, and the next cursor',
  caller: SOURCES_CALLER,
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ name: 'string', label: 'string', types: 'array' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one source a tenant can send as or subscribe to',
      fields: Object.freeze({
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the name of the source; it is the key too',
        }),
        label: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'what a person sees it called',
        }),
        types: Object.freeze({
          shape: Object.freeze({
            kind: 'array',
            item: Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                name: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
                label: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
                description: Object.freeze({
                  shape: Object.freeze({ kind: 'text' }),
                  optional: true,
                  says: 'one line a person reads about this kind',
                }),
                kind: Object.freeze({ shape: Object.freeze({ kind: 'json' }), optional: true }),
                subject: Object.freeze({ shape: Object.freeze({ kind: 'json' }), optional: true }),
                subscribable: Object.freeze({
                  shape: Object.freeze({ kind: 'array', item: Object.freeze({ kind: 'text' }) }),
                  optional: true,
                }),
                nameable: Object.freeze({
                  shape: Object.freeze({ kind: 'array', item: Object.freeze({ kind: 'text' }) }),
                  optional: true,
                }),
                defaults: Object.freeze({ shape: Object.freeze({ kind: 'json' }), optional: true }),
                external: Object.freeze({
                  shape: Object.freeze({ kind: 'boolean' }),
                  optional: true,
                }),
              }),
            }),
          }),
          says: 'the kinds of event it tells, each one a person can subscribe to on its own',
        }),
        pullEveryMs: Object.freeze({
          shape: Object.freeze({ kind: 'integer' }),
          optional: true,
          says: 'how often it is pulled, in milliseconds',
        }),
        pull: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: Object.freeze([
              Object.freeze({ name: 'input', shape: Object.freeze({ kind: 'json' }) }),
            ]),
            gives: Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                events: Object.freeze({
                  shape: Object.freeze({
                    kind: 'array',
                    item: Object.freeze({
                      kind: 'object',
                      fields: Object.freeze({
                        id: Object.freeze({
                          shape: Object.freeze({ kind: 'text' }),
                          says: '1..200 chars',
                        }),
                        type: Object.freeze({
                          shape: Object.freeze({ kind: 'text' }),
                          says: 'a declared type.name',
                        }),
                        subject: Object.freeze({
                          shape: Object.freeze({
                            kind: 'one-of',
                            shapes: Object.freeze([
                              Object.freeze({ kind: 'text' }),
                              Object.freeze({ kind: 'null' }),
                            ]),
                          }),
                          says: 'non-empty string or null (must match subject.presence)',
                        }),
                        at: Object.freeze({
                          shape: Object.freeze({ kind: 'text' }),
                          says: 'ISO 8601 UTC instant ending in Z',
                        }),
                        title: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
                        body: Object.freeze({
                          shape: Object.freeze({ kind: 'text' }),
                          says: 'required string (use "" when empty)',
                        }),
                        locator: Object.freeze({
                          shape: Object.freeze({
                            kind: 'one-of',
                            shapes: Object.freeze([
                              Object.freeze({ kind: 'null' }),
                              Object.freeze({ kind: 'json' }),
                            ]),
                          }),
                          says: 'required: null or a locator object',
                        }),
                      }),
                    }),
                  }),
                }),
                cursor: Object.freeze({
                  shape: Object.freeze({
                    kind: 'one-of',
                    shapes: Object.freeze([
                      Object.freeze({ kind: 'text' }),
                      Object.freeze({ kind: 'null' }),
                    ]),
                  }),
                  says: 'required: non-empty string cursor (JSON.stringify if structured) or null, never an object',
                }),
              }),
            }),
          }),
          optional: true,
          says: 'for external polling only; omit pull when your plugin pushes events directly with ports.notifications.send',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then subscribe to one of its types: what it pulls becomes a notification of this tenant.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a name with two declarations is no source the tenant can send as or subscribe to; nor is a declaration that does not hold or whose name is not its key. A pull that throws or passes the time limit has pulled nothing this time and is tried again later; failing as many times in a row as it may, the source publishes 信源断了 until a pull lands',
  version: 1,
  revision: 4,
  keys: 'public',
  conformance: null,
  summary:
    'The notification sources: each item is the declaration of one, its event types and who may be named, and an optional pull the host calls every pullEveryMs while someone subscribes. Read in the scope of the tenant who sends or subscribes; a source of the deployment is locked.',
  example: SOURCE_EXAMPLE,
})

const channelsContract: Contract = Object.freeze({
  name: NOTIFICATION_CHANNELS_POINT,
  title: '投递渠道',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the channel',
  gives:
    'when a delivery is due: the principal it delivers as, the tenant, the recipient, the address and the unit; a channel of a plugin finds its ports on the same argument',
  caller: CHANNELS_CALLER,
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({
      name: 'string',
      label: 'string',
      address: 'object',
      leavesSystem: 'boolean',
      defaultMinIntervalMs: 'number',
      deliver: 'function',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one way a notification leaves for a person',
      fields: Object.freeze({
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the name of the channel; it is the key too',
        }),
        label: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'what a person sees it called',
        }),
        address: Object.freeze({
          shape: Object.freeze({ kind: 'json' }),
          says: 'what an address of this channel looks like, as a person writes one',
        }),
        leavesSystem: Object.freeze({
          shape: Object.freeze({ kind: 'boolean' }),
          says: 'true when a delivery goes outside this deployment',
        }),
        defaultMinIntervalMs: Object.freeze({
          shape: Object.freeze({ kind: 'integer' }),
          says: 'the least time between two deliveries unless the tenant says otherwise',
        }),
        deliver: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'due', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'sends one notification and answers whether it went',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then add an address of this channel and let something notify you: the delivery is offered to it.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a deliver that throws or fails is a failed delivery, retried by the rules of the tenant; a name with two channels is absent, and so is a channel that does not hold or whose name is not its key',
  version: 1,
  revision: 2,
  keys: 'private',
  conformance: null,
  summary:
    'The channels deliveries go through: each item is one channel. Read in the scope of the tenant whose delivery is due; a channel of the deployment is locked; withdrawing waits for the deliveries in flight.',
  example: CHANNEL_EXAMPLE,
})

export const NOTIFICATION_STRATEGIES_POINT = 'notification.strategies'

const STRATEGY_EXAMPLE = [
  '{"point":"notification.strategies","key":"notes.hourly","module":"strategy.js","export":"strategy"}',
  'strategy.js:',
  'export function strategy() {',
  '  const hour = 3600000',
  '  return {',
  '    title: "Everything once an hour",',
  '    batches: params => [{ name: "all", boundMs: hour }],',
  '    batchOf: (params, entry) => "all",',
  '    validate: (params, ceiling) => ({ kind: "usable" }),',
  '    plan: view => ({',
  '      remind: Date.parse(view.now) % hour === 0 ? view.pending.map(entry => entry.id) : [],',
  '      askAgainAt: new Date((Math.floor(Date.parse(view.now) / hour) + 1) * hour).toISOString(),',
  '    }),',
  '  }',
  '}',
].join('\n')

const strategiesContract: Contract = Object.freeze({
  name: NOTIFICATION_STRATEGIES_POINT,
  title: '注意力策略种类',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the kind, <domain>.<name>',
  gives: 'validate: the params and the wake ceiling; plan: the view of one recipient',
  item: Object.freeze({
    kind: 'pure',
    fields: Object.freeze({
      title: 'string',
      batches: 'function',
      batchOf: 'function',
      validate: 'function',
      plan: 'function',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one way of deciding which pending notifications to remind of now',
      fields: Object.freeze({
        title: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'what a person sees this strategy called',
        }),
        batches: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'params', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'the batches this strategy works in, from its parameters',
        }),
        batchOf: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [
              Object.freeze({ name: 'params', shape: Object.freeze({ kind: 'json' }) }),
              Object.freeze({ name: 'pending', shape: Object.freeze({ kind: 'json' }) }),
            ],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'which batch one pending notification falls in',
        }),
        validate: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [
              Object.freeze({ name: 'params', shape: Object.freeze({ kind: 'json' }) }),
              Object.freeze({ name: 'ceiling', shape: Object.freeze({ kind: 'json' }) }),
            ],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'whether these parameters are usable under the wake ceiling',
        }),
        plan: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'view', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'what to remind this recipient of now',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then set a recipient to this strategy: what it plans is what the reminders follow.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a kind that throws, times out or answers out of shape leaves the recipient on the default strategy this time; a name with two kinds is absent, and so is an item that is no kind',
  version: 1,
  revision: 1,
  keys: 'public',
  conformance: null,
  example: STRATEGY_EXAMPLE,
  summary:
    'The attention strategy kinds: each item answers which pending notifications of one recipient to remind now, by pure functions. Read in the scope of the tenant for each recipient it is asked about; the official notification.tiered is locked.',
})

function entryOf(point: string, key: string, item: object, by: Instance): Entry {
  return {
    point,
    key,
    id: '',
    scope: deployment,
    rank: 0,
    digest: `${key}@${by.fiber}#${by.generation}`,
    item,
    lock: true,
  }
}

export type ScopeOf = (tenant: TenantId) => Scope

type Problem = (item: unknown) => string | null
const problems = new WeakMap<object, string | null>()

function holds(problem: Problem, key: string, item: unknown): boolean {
  if (typeof item !== 'object' || item === null) return false
  if (!problems.has(item)) problems.set(item, problem(item))
  return problems.get(item) === null && (item as { name?: unknown }).name === key
}

function single<I>(
  tree: Pick<DynamisService, 'registry'>,
  [point, problem]: readonly [string, Problem],
  key: string,
  scope: Scope,
): I | 'none' | 'two' | 'unread' {
  const listing = list<I>(tree.registry(), point, key, scope)
  if (listing.kind !== 'read') return 'unread'
  if (listing.conflicts.length > 0) return 'two'
  const [one] = listing.items
  return one !== undefined && holds(problem, key, one.entry.item) ? one.entry.item : 'none'
}

function held<I>(
  tree: Pick<DynamisService, 'registry'>,
  [point, problem]: readonly [string, Problem],
  scope: Scope,
) {
  const listing = list<I>(tree.registry(), point, null, scope)
  if (listing.kind !== 'read') return undefined
  return listing.items.flatMap(({ entry }) =>
    holds(problem, entry.key, entry.item) ? [entry.item] : [],
  )
}

const SOURCES = [NOTIFICATION_SOURCES_POINT, sourceProblem] as const
const CHANNELS = [NOTIFICATION_CHANNELS_POINT, channelProblem] as const

export function sourcesOn(tree: Pick<DynamisService, 'registry'>, scopeOf: ScopeOf) {
  return {
    lookup(name: SourceName, tenant: TenantId): SourceLookup {
      const one = single<SourceDeclaration>(tree, SOURCES, name, scopeOf(tenant))
      if (one === 'none') return { kind: 'absent' }
      return one === 'two' || one === 'unread'
        ? { kind: 'unreadable' }
        : { kind: 'registered', declaration: withPullStanding(one) }
    },
    list(tenant: TenantId): readonly SourceLookup[] {
      const read = held<SourceDeclaration>(tree, SOURCES, scopeOf(tenant))
      if (read === undefined) return [{ kind: 'unreadable' }]
      return read.map(declaration => ({
        kind: 'registered',
        declaration: withPullStanding(declaration),
      }))
    },
  }
}

export function channelsOn(tree: Pick<DynamisService, 'registry'>, scopeOf: ScopeOf) {
  return {
    lookup(name: ChannelName, tenant: TenantId): ChannelLookup {
      const one = single<ChannelContribution>(tree, CHANNELS, name, scopeOf(tenant))
      return typeof one === 'string' ? { kind: 'absent' } : { kind: 'registered', channel: one }
    },
    list(tenant: TenantId): readonly ChannelContribution[] {
      return held<ChannelContribution>(tree, CHANNELS, scopeOf(tenant)) ?? []
    },
  }
}

export function strategiesOn(tree: Pick<DynamisService, 'registry'>, scopeOf: ScopeOf) {
  return {
    lookup(name: string, tenant: TenantId): StrategyLookup {
      const listing = list<HostedStrategyKind>(
        tree.registry(),
        NOTIFICATION_STRATEGIES_POINT,
        name,
        scopeOf(tenant),
      )
      if (listing.kind !== 'read' || listing.conflicts.length > 0) return { kind: 'absent' }
      const [one] = listing.items
      return one !== undefined && strategyProblem(one.entry.item) === null
        ? { kind: 'registered', strategy: one.entry.item }
        : { kind: 'absent' }
    },
  }
}

export function putStrategies(
  ctx: Context,
  kinds: readonly (readonly [string, StrategyKind])[],
): void {
  const tree = ctx.get(dynamisKey) as DynamisService
  ctx.effect(() => tree.put([declare(strategiesContract)]), 'notificationStrategies.declare')
  for (const [name, kind] of kinds)
    ctx.effect(
      () => tree.put(by => [entryOf(NOTIFICATION_STRATEGIES_POINT, name, kind, by)]),
      'notificationStrategies.register',
    )
}

/** Puts a source on the point for the whole deployment, locked, as an effect of the caller: it leaves with the caller's scope. */
export function putSource(ctx: Context, declaration: SourceDeclaration): void {
  const admitted = admitSource(declaration)
  const tree = ctx.get(dynamisKey) as DynamisService
  ctx.effect(
    () => tree.put(by => [entryOf(NOTIFICATION_SOURCES_POINT, admitted.name, admitted, by)]),
    'notificationSources.register',
  )
}

/** Puts a channel on the point for the whole deployment, locked, as an effect of the caller; it leaves once the deliveries in flight settle. */
export function putChannel(ctx: Context, channel: ChannelContribution): void {
  const held = holdChannel(channel)
  const tree = ctx.get(dynamisKey) as DynamisService
  ctx.effect(
    () =>
      tree.put(by => [entryOf(NOTIFICATION_CHANNELS_POINT, channel.name, held.offered, by)], {
        drain: held.close,
      }),
    'notificationChannels.register',
  )
}

/** The extension point `notification.sources`. `register` is the effect of the caller (IC-13); `registerFor` puts one in the scope of a tenant, unlocked, replaces its last one of that name, and answers how to take it back. */
export abstract class NotificationSourcesService extends Service {
  static readonly provide = 'notificationSources'
  protected readonly tree: DynamisService

  constructor(ctx: Context) {
    super(ctx, NotificationSourcesService.provide)
    const tree = ctx.get(dynamisKey) as DynamisService
    tree.put([declare(sourcesContract)])
    this.tree = tree
  }

  register(declaration: SourceDeclaration): void {
    putSource(this.ctx, declaration)
  }

  abstract registerFor(tenant: TenantId, declaration: SourceDeclaration): () => void

  abstract lookup(name: SourceName, tenant: TenantId): SourceLookup
}
export const notificationSourcesKey = NotificationSourcesService.provide

/** The extension point `notification.channels`. Withdrawing ends when no delivery is in flight. */
export abstract class NotificationChannelsService extends Service {
  static readonly provide = 'notificationChannels'
  protected readonly tree: DynamisService

  constructor(ctx: Context) {
    super(ctx, NotificationChannelsService.provide)
    const tree = ctx.get(dynamisKey) as DynamisService
    tree.put([declare(channelsContract)])
    this.tree = tree
  }

  register(channel: ChannelContribution): void {
    putChannel(this.ctx, channel)
  }

  abstract lookup(name: ChannelName, tenant: TenantId): ChannelLookup
  abstract placeChanged(tenant: TenantId): void
}
export const notificationChannelsKey = NotificationChannelsService.provide

/** The standing items between this group and the rest: what it publishes about itself (its blocked destinations, the sources whose pulls failed), and where a publisher says that its items of a tenant may have changed. */
export abstract class NotificationStandingService extends Service {
  static readonly provide = 'notificationStanding'

  constructor(ctx: Context) {
    super(ctx, NotificationStandingService.provide)
  }

  abstract readonly blocked: (tenant: TenantId) => Promise<StandingRead>
  abstract readonly pullTroubles: (tenant: TenantId) => Promise<StandingRead>
  abstract readonly changed: (tenant?: TenantId) => void
}
export const notificationStandingKey = NotificationStandingService.provide

/** @owner packages/notification/notification-cordis-contract */
export abstract class NotificationChangesService extends Service implements NotificationChangeFeed {
  static readonly provide = 'notificationChanges'

  constructor(ctx: Context) {
    super(ctx, NotificationChangesService.provide)
  }

  abstract readonly subscribe: NotificationChangeFeed['subscribe']
}
export const notificationChangesKey = NotificationChangesService.provide

/** @owner packages/notification/notification-cordis-contract */
export abstract class NotificationDemandService extends Service implements NotificationDemand {
  static readonly provide = 'notificationDemand'

  constructor(ctx: Context) {
    super(ctx, NotificationDemandService.provide)
  }

  abstract readonly wanted: NotificationDemand['wanted']
}
export const notificationDemandKey = NotificationDemandService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    notificationSending: NotificationSendingService
    notificationInbox: NotificationInboxService
    notificationSubscriptions: NotificationSubscriptionsService
    notificationDestinations: NotificationDestinationsService
    notificationCatalog: NotificationCatalogService
    notificationSources: NotificationSourcesService
    notificationChanges: NotificationChangesService
    notificationDemand: NotificationDemandService
    notificationChannels: NotificationChannelsService
    notificationStanding: NotificationStandingService
  }
}
