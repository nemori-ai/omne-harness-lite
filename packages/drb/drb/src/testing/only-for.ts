import type { Actor, Drb, DrbId, Instant, NewMember, TenantId } from '@omne-harness/drb-contract'
import type { DrbStore } from '../store.ts'

/** Stores a DRB that is only for one consumer, as attaching a second workspace does: no operation of a caller names one so. */
export async function storeOnlyFor(
  store: Pick<DrbStore, 'create'>,
  tenant: TenantId,
  id: DrbId,
  onlyFor: string,
  members: readonly NewMember[],
): Promise<Drb> {
  const by: Actor = { kind: 'person', principal: 'p1' }
  const made = await store.create(tenant, {
    id,
    tenant,
    title: '',
    onlyFor,
    purpose: '',
    scope: '',
    members,
    sleep: { kind: 'never', reason: 'only for one session' },
    derivedFrom: null,
    by,
    at: '2026-11-30T09:00:00.000Z' as Instant,
    request: `only for ${onlyFor}: ${id}`,
    intent: onlyFor,
  })
  if (made.kind !== 'committed' || made.value.kind !== 'created')
    throw new Error(`not stored: ${JSON.stringify(made)}`)
  return made.value.drb
}
