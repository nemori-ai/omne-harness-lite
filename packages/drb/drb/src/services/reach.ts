import { reach, reachedFrom, selectedDrb, DRB_KIND } from '@omne-harness/drb-contract'
import type {
  Actor,
  Asker,
  Consumers,
  Drb,
  DrbId,
  Outcome,
  TenantId,
} from '@omne-harness/drb-contract'
import { done, uncommitted, unread } from '../outcome.ts'
import { NO_PORT, type DrbDependencies } from './context.ts'
import { leftWith } from './guard.ts'

const UNREAD = 'the DRB storage cannot be read now'

/** Ends the intents of a consumer on the DRBs its selection no longer reaches: what was written for them is removed at the next reconciling. */
export async function pruneOutOfReach(
  deps: DrbDependencies,
  asker: Asker,
  consumer: string,
  selected: DrbId | null,
): Promise<void> {
  const following = await deps.store.following(asker.tenant)
  const live = await deps.store.live(asker.tenant)
  if (live.kind === 'unavailable' || following.kind === 'unavailable') return
  const follows = following.value.intents.some(
    ({ recipient }) => recipient.kind === 'session' && recipient.consumer === consumer,
  )
  if (!follows) return
  const tenant = new Map(live.value.map(drb => [drb.id, drb]))
  const reached = reach(tenant, selected === null ? null : { kind: DRB_KIND, identity: selected })
  const command = { kind: 'leave', consumer, reached, at: deps.clock.now() } as const
  await deps.store.subscription(asker.tenant, command)
}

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
    if (selected.kind === 'read')
      await pruneOutOfReach(deps, asker, ref, selectedDrb(selected.value))
  }
}

type Mark = Readonly<{ kind: 'used' | 'left'; consumer: string }>
const chains = new WeakMap<DrbDependencies, Map<string, Promise<unknown>>>()

/** One reconciling at a time for one consumer of one tenant, so two that meet do not mark the same change twice. */
export function serially<T>(deps: DrbDependencies, key: string, run: () => Promise<T>): Promise<T> {
  const held = chains.get(deps) ?? new Map<string, Promise<unknown>>()
  chains.set(deps, held)
  const next = (held.get(key) ?? Promise.resolve()).then(run, run)
  const tail = next.catch(() => undefined)
  held.set(key, tail)
  void tail.then(() => held.get(key) === tail && held.delete(key))
  return next
}

/** Keeps the places for reading only that a consumer left with a DRB it no longer selects, before the record says it left: told again until it does. */
async function keepLeft(
  deps: DrbDependencies,
  asker: Asker,
  consumer: string,
  left: readonly DrbId[],
  to: DrbId | null,
): Promise<Outcome<null>> {
  if (left.length === 0) return done(null)
  const live = await deps.store.live(asker.tenant)
  if (live.kind === 'unavailable') return unread(live)
  const tenant = new Map(live.value.map(drb => [drb.id, drb]))
  const selected =
    to === null ? await deps.ports().consumers?.selected(asker.tenant, consumer) : null
  const now =
    selected?.kind === 'read' && selected.value.kind === 'resource' ? selected.value.ref : null
  const put = leftWith(tenant, left, to === null ? now : { kind: DRB_KIND, identity: to })
  if (put.length === 0) return done(null)
  const answer = await deps.store.keep(asker.tenant, [{ consumers: [consumer], put, drop: [] }])
  return answer.kind === 'committed' ? done(null) : uncommitted(answer)
}

/** Brings the record of who uses what to what the consumer reaches now: by state, so a change told twice is marked once and one not told is marked when it next comes. */
export function reconcile(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  consumer: string,
  to: DrbId | null,
): Promise<Outcome<null>> {
  return serially(deps, JSON.stringify([asker.tenant, consumer]), async () => {
    await pruneOutOfReach(deps, asker, consumer, to)
    const thought = await deps.store.usedBy(asker.tenant, consumer)
    if (thought.kind === 'unavailable') return unread(thought)
    const kept = await keepLeft(
      deps,
      asker,
      consumer,
      thought.value.filter(drb => drb !== to),
      to,
    )
    if (kept.kind !== 'done') return kept
    const marks: [DrbId, Mark][] = thought.value
      .filter(drb => drb !== to)
      .map(drb => [drb, { kind: 'left', consumer }])
    if (to !== null && !thought.value.includes(to)) marks.push([to, { kind: 'used', consumer }])
    for (const [drb, what] of marks) {
      const answer = await deps.store.note(asker.tenant, { drb, by, at: deps.clock.now(), what })
      if (answer.kind !== 'committed') return uncommitted(answer)
    }
    return done(null)
  })
}

type Unread = Readonly<{ drb: DrbId; reason: string }>

/** Who uses which DRB in use, by the consumers port; a consumer whose selection cannot be read is left out and named. */
async function selections(consumers: Consumers, tenant: TenantId, open: readonly DrbId[]) {
  const using = await consumers.using(tenant, open)
  if (using.kind === 'unavailable') return open.map(drb => ({ drb, reason: using.reason }))
  const real = new Map<string, DrbId | null>()
  const unread: Unread[] = []
  for (const { ref } of using.value) {
    const selected = await consumers.selected(tenant, ref)
    if (selected.kind === 'read') real.set(ref, selectedDrb(selected.value))
    else unread.push(...open.map(drb => ({ drb, reason: `${ref}: ${selected.reason}` })))
  }
  return unread.length > 0 ? unread : real
}

/** The authoritative pass over a tenant: who the consumers port says uses each DRB in use, against who the record holds to. */
export async function reconcileTenant(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  live: readonly Drb[],
): Promise<readonly Unread[]> {
  const { consumers } = deps.ports()
  const open = live.filter(drb => drb.life.state === 'open').map(drb => drb.id)
  if (open.length === 0) return []
  if (consumers === undefined) return open.map(drb => ({ drb, reason: NO_PORT('consumers') }))
  const real = await selections(consumers, asker.tenant, open)
  if (!(real instanceof Map)) return real
  const thought = new Map<string, DrbId[]>()
  for (const drb of open) {
    const users = await deps.store.usersOf(asker.tenant, drb)
    if (users.kind === 'unavailable') return [{ drb, reason: UNREAD }]
    for (const user of users.value) thought.set(user, [...(thought.get(user) ?? []), drb])
  }
  const left: Unread[] = []
  for (const consumer of new Set([...real.keys(), ...thought.keys()])) {
    const to = real.get(consumer) ?? null
    const held = thought.get(consumer) ?? []
    if (held.length === (to === null ? 0 : 1) && (to === null || held.includes(to))) continue
    const answer = await reconcile(deps, asker, by, consumer, to)
    if (answer.kind !== 'done')
      left.push({ drb: to ?? held[0]!, reason: `${consumer}: ${answer.kind}` })
  }
  return left
}
