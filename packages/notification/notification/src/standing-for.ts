import {
  findEventType,
  selectRecipients,
  type Instant,
  type RecipientRef,
  type Selected,
  type StandingItem,
  type StandingRead,
  type TenantId,
} from '@omne-harness/notification-contract'
import type { StandingItems } from './ports.ts'
import type { NotificationSources } from './registries.ts'
import type { NotificationStore } from './store.ts'

export type StandingForDependencies = Readonly<{
  standing: StandingItems
  sources: NotificationSources
  store: Pick<NotificationStore, 'subscriptionsFor'>
}>

export type AddressedItem = Readonly<{ item: StandingItem; selected: readonly Selected[] }>

/** Who a standing item is for, among these recipients. Null: it cannot be decided now. */
async function addressees(
  deps: StandingForDependencies,
  tenant: TenantId,
  item: StandingItem,
  recipients: readonly RecipientRef[],
  now: Instant,
): Promise<readonly Selected[] | null> {
  const source = deps.sources.lookup(item.source, tenant)
  const declared =
    source.kind === 'registered' ? findEventType(source.declaration, item.type) : null
  if (declared?.kind.kind !== 'standing') return []
  const subscriptions = await deps.store.subscriptionsFor(tenant, item.source, item.type)
  if (subscriptions.kind === 'unavailable') return null
  const addressing = { subject: item.subject, named: [], origin: null }
  return selectRecipients(addressing, declared, recipients, subscriptions.value, now)
}

/** The tenant's open standing items and who among these recipients each is for. Null: not known, never none. */
export async function standingFor(
  deps: StandingForDependencies,
  tenant: TenantId,
  recipients: readonly RecipientRef[],
  now: Instant,
): Promise<readonly AddressedItem[] | null> {
  let read: StandingRead
  try {
    read = await deps.standing.read(tenant)
  } catch {
    return null
  }
  if (read.kind !== 'ok') return null
  const addressed: AddressedItem[] = []
  for (const item of read.items) {
    const selected = await addressees(deps, tenant, item, recipients, now)
    if (selected === null) return null
    addressed.push({ item, selected })
  }
  return addressed
}
