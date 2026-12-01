import {
  demandOf,
  findEventType,
  type AtSource,
  type Demand,
  type NotificationDemand,
  type SourceName,
  type Subscription,
  type TenantId,
} from '@omne-harness/notification-contract'
import type { Clock } from './ports.ts'
import type { NotificationSources } from './registries.ts'
import type { NotificationStore } from './store.ts'

export type DemandDependencies = Readonly<{
  store: Pick<NotificationStore, 'subscriptionsFor'>
  clock: Clock
  /** Where the declarations are read; without it, or without a declaration, no source side is answered. */
  sources?: Pick<NotificationSources, 'lookup'>
}>

/** The attributes each type of the source declared it can filter at the source; null when unreadable. */
function atSourceOf(
  sources: Pick<NotificationSources, 'lookup'> | undefined,
  tenant: TenantId,
  name: SourceName,
): AtSource | null {
  if (sources === undefined) return null
  try {
    const source = sources.lookup(name, tenant)
    if (source.kind !== 'registered') return null
    const { declaration } = source
    return type =>
      (findEventType(declaration, type)?.attributes ?? [])
        .filter(each => each.atSource)
        .map(each => each.name)
  } catch {
    return null
  }
}

/** The source side's read of its subscriptions: no recipient's inbox, so no recipient's authority. */
export function createDemand(deps: DemandDependencies): NotificationDemand {
  return {
    async wanted(tenant, source, types): Promise<Demand | 'unavailable'> {
      const subscriptions: Subscription[] = []
      for (const type of types) {
        const read = await deps.store.subscriptionsFor(tenant, source, type)
        if (read.kind === 'unavailable') return 'unavailable'
        subscriptions.push(...read.value)
      }
      const atSource = atSourceOf(deps.sources, tenant, source)
      return atSource === null
        ? demandOf(subscriptions, deps.clock.now())
        : demandOf(subscriptions, deps.clock.now(), atSource)
    },
  }
}
