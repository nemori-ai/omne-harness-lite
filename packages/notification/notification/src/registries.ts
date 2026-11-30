import {
  admitSource,
  holdChannel,
  type ChannelContribution,
  type ChannelLookup,
  type ChannelName,
  type SourceDeclaration,
  type SourceLookup,
  type SourceName,
  type HostedStrategyKind,
  type StrategyLookup,
  type TenantId,
} from '@omne-harness/notification-contract'

export {
  CHANNEL_WITHDRAWN,
  NotificationRegistrationError,
} from '@omne-harness/notification-contract'

/** The sources a tenant can send as and subscribe to: the deployment's and its own. A name with two declarations answers `unreadable`. */
export interface NotificationSources {
  lookup(name: SourceName, tenant: TenantId): SourceLookup
  /** Every source there for this tenant now, a name with two declarations left out. */
  list(tenant: TenantId): readonly SourceLookup[]
}

/** The channels deliveries of a tenant go through. A name with two channels is absent. */
export interface NotificationChannels {
  lookup(name: ChannelName, tenant: TenantId): ChannelLookup
  list(tenant: TenantId): readonly ChannelContribution[]
}

export type SourceRegistry = NotificationSources &
  Readonly<{ register(declaration: SourceDeclaration): () => void }>

export type ChannelRegistry = NotificationChannels &
  Readonly<{
    /** The result withdraws: absent at once, settled when no delivery is in flight. */
    register(channel: ChannelContribution): () => Promise<void>
  }>

function only<T>(all: readonly T[]): T | 'none' | 'two' {
  if (all.length === 0) return 'none'
  return all.length === 1 ? (all[0] as T) : 'two'
}

/** The sources held in memory, for a use without the registry: every tenant sees them all. */
export function createSourceRegistry(onChange: () => void = () => {}): SourceRegistry {
  let held: readonly Readonly<{ declaration: SourceDeclaration }>[] = []
  const named = (name: SourceName) => held.filter(({ declaration }) => declaration.name === name)
  return {
    register(declaration) {
      const mine = { declaration: admitSource(declaration) }
      held = [...held, mine]
      onChange()
      return () => {
        if (!held.includes(mine)) return
        held = held.filter(each => each !== mine)
        onChange()
      }
    },
    lookup(name) {
      const one = only(named(name))
      if (one === 'none') return { kind: 'absent' }
      return one === 'two' ? { kind: 'unreadable' } : { kind: 'registered', ...one }
    },
    list() {
      return held
        .filter(({ declaration }) => named(declaration.name).length === 1)
        .map(({ declaration }) => ({ kind: 'registered', declaration }))
    },
  }
}

/** The channels held in memory, for a use without the registry: every tenant sees them all. */
export function createChannelRegistry(onChange: () => void = () => {}): ChannelRegistry {
  let open: readonly ChannelContribution[] = []
  const named = (name: ChannelName) => open.filter(channel => channel.name === name)
  return {
    register(channel) {
      const held = holdChannel(channel)
      open = [...open, held.offered]
      onChange()
      let withdrawn: Promise<void> | undefined
      return () =>
        (withdrawn ??= (() => {
          open = open.filter(each => each !== held.offered)
          onChange()
          return held.close()
        })())
    },
    lookup(name) {
      const one = only(named(name))
      return one === 'none' || one === 'two'
        ? { kind: 'absent' }
        : { kind: 'registered', channel: one }
    },
    list: () => open.filter(channel => named(channel.name).length === 1),
  }
}

export interface NotificationStrategies {
  lookup(name: string, tenant: TenantId): StrategyLookup
}

export type StrategyRegistry = NotificationStrategies &
  Readonly<{ register(name: string, strategy: HostedStrategyKind): () => void }>

export function createStrategyRegistry(): StrategyRegistry {
  let held: readonly Readonly<{ name: string; strategy: HostedStrategyKind }>[] = []
  return {
    register(name, strategy) {
      const mine = { name, strategy }
      held = [...held, mine]
      return () => void (held = held.filter(each => each !== mine))
    },
    lookup(name) {
      const one = only(held.filter(each => each.name === name))
      return one === 'none' || one === 'two'
        ? { kind: 'absent' }
        : { kind: 'registered', strategy: one.strategy }
    },
  }
}
