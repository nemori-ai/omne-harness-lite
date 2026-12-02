import { pruneSubscriptions, reachedFrom, DRB_KIND } from '@omne-harness/drb-contract'
import type { Asker, DrbId } from '@omne-harness/drb-contract'
import type { DrbDependencies } from './context.ts'

/** Ends the subscriptions of a consumer to the DRBs its selection no longer reaches. */
export async function pruneOutOfReach(
  deps: DrbDependencies,
  asker: Asker,
  consumer: string,
  selected: DrbId | null,
): Promise<void> {
  const { subscriptions } = deps.ports()
  const live = await deps.store.live(asker.tenant)
  if (subscriptions === undefined || live.kind === 'unavailable') return
  const tenant = new Map(live.value.map(drb => [drb.id, drb]))
  const selection = selected === null ? null : { kind: DRB_KIND, identity: selected }
  const kept = pruneSubscriptions(tenant, selection, new Set(tenant.keys()))
  const ended = [...tenant.keys()].filter(id => !kept.has(id))
  await subscriptions.prune(asker.tenant, consumer, ended)
}

/** After a DRB changed its members: the same for each consumer whose selection reaches it. */
export async function pruneAround(
  deps: DrbDependencies,
  asker: Asker,
  changed: DrbId,
): Promise<void> {
  const { consumers } = deps.ports()
  const live = await deps.store.live(asker.tenant)
  if (consumers === undefined || live.kind === 'unavailable') return
  const tenant = new Map(live.value.map(drb => [drb.id, drb]))
  const using = await consumers.using(asker.tenant, reachedFrom(tenant, changed))
  if (using.kind === 'unavailable') return
  for (const { ref } of using.value) {
    const selected = await consumers.selected(asker.tenant, ref)
    if (selected.kind === 'read') await pruneOutOfReach(deps, asker, ref, selected.value)
  }
}
