import {
  demandOf,
  type Demand,
  type NotificationDemand,
  type Subscription,
} from '@omne-harness/notification-contract'
import type { Clock } from './ports.ts'
import type { NotificationStore } from './store.ts'

export type DemandDependencies = Readonly<{
  store: Pick<NotificationStore, 'subscriptionsFor'>
  clock: Clock
}>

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
      return demandOf(subscriptions, deps.clock.now())
    },
  }
}
