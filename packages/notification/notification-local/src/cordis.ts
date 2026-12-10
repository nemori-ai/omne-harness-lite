import type { Context } from '@deepseek-ai/cordis'
import {
  admitSource,
  type NotificationCatalog,
  type NotificationChangeFeed,
  type NotificationDemand,
  type NotificationDestinations,
  type NotificationInbox,
  type NotificationSending,
  type NotificationSubscriptions,
  type SourceDeclaration,
  type TenantId,
} from '@omne-harness/notification-contract'
import type { NotificationChannels, NotificationSources } from '@omne-harness/notification'
import {
  channelsOn,
  NOTIFICATION_CHANNELS_POINT,
  NOTIFICATION_SOURCES_POINT,
  putChannel,
  putStrategies,
  strategiesOn,
  putSource,
  sourcesOn,
  type ScopeOf,
  NotificationCatalogService,
  NotificationChangesService,
  NotificationStandingService,
  NotificationChannelsService,
  NotificationDemandService,
  NotificationDestinationsService,
  NotificationInboxService,
  NotificationSendingService,
  NotificationSourcesService,
  NotificationSubscriptionsService,
} from '@omne-harness/notification-cordis-contract/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import {
  createNotificationLocalApplication,
  type NotificationLocalOptions,
  type Own,
} from './application.ts'

/** What the assembly gives: everything but the storage and the registry, which are injected. `scopeOf`: the scope a tenant reads the points in. */
export type NotificationLocalConfiguration = Omit<NotificationLocalOptions, 'sql' | 'registry'> &
  Readonly<{ sql: Omit<NotificationLocalOptions['sql'], 'storage'>; scopeOf: ScopeOf }>

class LocalSending extends NotificationSendingService {
  readonly send: NotificationSending['send']
  readonly querySend: NotificationSending['querySend']
  readonly closeScope: NotificationSending['closeScope']
  readonly prune: NotificationSending['prune']
  constructor(ctx: Context, face: NotificationSending) {
    super(ctx)
    this.send = face.send
    this.querySend = face.querySend
    this.closeScope = face.closeScope
    this.prune = face.prune
  }
}

class LocalInbox extends NotificationInboxService {
  readonly list: NotificationInbox['list']
  readonly standing: NotificationInbox['standing']
  readonly read: NotificationInbox['read']
  readonly mark: NotificationInbox['mark']
  readonly snooze: NotificationInbox['snooze']
  constructor(ctx: Context, face: NotificationInbox) {
    super(ctx)
    this.list = face.list
    this.standing = face.standing
    this.read = face.read
    this.mark = face.mark
    this.snooze = face.snooze
  }
}

class LocalSubscriptions extends NotificationSubscriptionsService {
  readonly set: NotificationSubscriptions['set']
  readonly remove: NotificationSubscriptions['remove']
  readonly list: NotificationSubscriptions['list']
  readonly listTenant: NotificationSubscriptions['listTenant']
  readonly beat: NotificationSubscriptions['beat']
  readonly setBeat: NotificationSubscriptions['setBeat']
  readonly strategy: NotificationSubscriptions['strategy']
  readonly setStrategy: NotificationSubscriptions['setStrategy']
  readonly setFocus: NotificationSubscriptions['setFocus']
  readonly setCeiling: NotificationSubscriptions['setCeiling']
  constructor(ctx: Context, face: NotificationSubscriptions) {
    super(ctx)
    this.set = face.set
    this.remove = face.remove
    this.list = face.list
    this.listTenant = face.listTenant
    this.beat = face.beat
    this.setBeat = face.setBeat
    this.strategy = face.strategy
    this.setStrategy = face.setStrategy
    this.setFocus = face.setFocus
    this.setCeiling = face.setCeiling
  }
}

class LocalDestinations extends NotificationDestinationsService {
  readonly add: NotificationDestinations['add']
  readonly change: NotificationDestinations['change']
  readonly remove: NotificationDestinations['remove']
  readonly list: NotificationDestinations['list']
  constructor(ctx: Context, face: NotificationDestinations) {
    super(ctx)
    this.add = face.add
    this.change = face.change
    this.remove = face.remove
    this.list = face.list
  }
}

class LocalCatalog extends NotificationCatalogService {
  readonly sources: NotificationCatalog['sources']
  readonly channels: NotificationCatalog['channels']
  constructor(ctx: Context, face: NotificationCatalog) {
    super(ctx)
    this.sources = face.sources
    this.channels = face.channels
  }
}

/** The same content gives the same text, whatever order its keys were written in. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`
}

class LocalSources extends NotificationSourcesService {
  readonly lookup: NotificationSources['lookup']
  private readonly scopeOf: ScopeOf
  /** What this service put for a tenant under a name, so putting it again takes the last one back first. */
  private readonly placed = new Map<string, () => void>()
  constructor(ctx: Context, given: Readonly<{ sources: NotificationSources; scopeOf: ScopeOf }>) {
    super(ctx)
    this.lookup = given.sources.lookup
    this.scopeOf = given.scopeOf
  }

  registerFor(tenant: TenantId, declaration: SourceDeclaration): () => void {
    const admitted = admitSource(declaration)
    const slot = JSON.stringify([tenant, admitted.name])
    this.placed.get(slot)?.()
    const withdraw = this.tree.put(() => [
      {
        point: NOTIFICATION_SOURCES_POINT,
        key: admitted.name,
        id: '',
        scope: this.scopeOf(tenant),
        rank: 0,
        digest: canonical(admitted),
        item: admitted,
      },
    ])
    const takeBack = () => {
      if (this.placed.get(slot) !== takeBack) return
      this.placed.delete(slot)
      withdraw()
    }
    this.placed.set(slot, takeBack)
    return takeBack
  }
}

class LocalDemand extends NotificationDemandService {
  readonly wanted: NotificationDemand['wanted']
  constructor(ctx: Context, demand: NotificationDemand) {
    super(ctx)
    this.wanted = demand.wanted
  }
}

class LocalChannels extends NotificationChannelsService {
  readonly lookup: NotificationChannels['lookup']
  readonly placeChanged: (tenant: TenantId) => void
  constructor(
    ctx: Context,
    given: { channels: NotificationChannels; look(tenant: TenantId): void },
  ) {
    super(ctx)
    this.lookup = given.channels.lookup
    this.placeChanged = tenant => given.look(tenant)
  }
}

const POINTS: readonly string[] = [NOTIFICATION_SOURCES_POINT, NOTIFICATION_CHANNELS_POINT]

/** What is placed on the two points now, so a change of any other point tells the observers nothing. */
const placedOn = (tree: DynamisService): string =>
  JSON.stringify(
    tree
      .registry()
      .placed.filter(placed => POINTS.includes(placed.point))
      .map(({ key, scope, digest }) => [key, scope, digest]),
  )

class LocalChanges extends NotificationChangesService {
  readonly subscribe: NotificationChangeFeed['subscribe']
  constructor(ctx: Context, feed: NotificationChangeFeed) {
    super(ctx)
    this.subscribe = feed.subscribe
  }
}

class LocalStanding extends NotificationStandingService {
  readonly blocked: NotificationStandingService['blocked']
  readonly pullTroubles: NotificationStandingService['pullTroubles']
  readonly changed: NotificationStandingService['changed']
  constructor(
    ctx: Context,
    given: Pick<NotificationStandingService, 'blocked' | 'pullTroubles' | 'changed'>,
  ) {
    super(ctx)
    this.blocked = given.blocked
    this.pullTroubles = given.pullTroubles
    this.changed = given.changed
  }
}

export function createNotificationLocalPlugin() {
  return {
    name: 'notification-local',
    inject: [storageKey, dynamisKey],
    async apply(ctx: Context, config: NotificationLocalConfiguration) {
      const tree = ctx.get(dynamisKey) as DynamisService
      const { scopeOf, ...rest } = config
      const sources = sourcesOn(tree, scopeOf)
      const channels = channelsOn(tree, scopeOf)
      const strategies = strategiesOn(tree, scopeOf)
      let look = (_tenant: TenantId): void => {}
      const points = [
        ctx.plugin(LocalSources, { sources, scopeOf }),
        ctx.plugin(LocalChannels, { channels, look: (tenant: TenantId) => look(tenant) }),
      ]
      await Promise.all(points.map(fiber => fiber.await()))
      // Each registration is an effect of this plugin: it leaves when the plugin unloads.
      const put = (own: Own) => {
        for (const source of own.sources) putSource(ctx, source)
        for (const channel of own.channels) putChannel(ctx, channel)
        putStrategies(ctx, own.strategies)
        return () => undefined
      }
      const application = await createNotificationLocalApplication({
        ...rest,
        sql: { ...config.sql, storage: ctx.storage },
        registry: { sources, channels, strategies, put },
      })
      look = application.look
      try {
        const bound = [
          ctx.plugin(LocalSending, application.sending),
          ctx.plugin(LocalInbox, application.inbox),
          ctx.plugin(LocalSubscriptions, application.subscriptions),
          ctx.plugin(LocalDestinations, application.destinations),
          ctx.plugin(LocalCatalog, application.catalog),
          ctx.plugin(LocalChanges, application.changes),
          ctx.plugin(LocalDemand, application.demand),
          ctx.plugin(LocalStanding, {
            blocked: application.blocked,
            pullTroubles: application.pullTroubles,
            changed: application.standingChanged,
          }),
        ]
        ctx.effect(() => () => application.close(), 'notification-local-drain')
        await Promise.all(bound.map(fiber => fiber.await()))
        let placed = placedOn(tree)
        ctx.on('dynamis-cordis/changed', () => {
          const now = placedOn(tree)
          if (now === placed) return
          placed = now
          application.catalogChanged()
        })
      } catch (error) {
        try {
          await application.close()
        } catch (cleanup) {
          throw new AggregateError([error, cleanup], 'Notification binding and cleanup failed')
        }
        throw error
      }
    },
  }
}
