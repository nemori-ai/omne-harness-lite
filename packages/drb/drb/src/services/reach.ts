import {
  placeOf,
  reach,
  reachedFrom,
  selectedDrb,
  writtenIn,
  DRB_KIND,
} from '@omne-harness/drb-contract'
import type {
  Actor,
  Asker,
  Consumers,
  Drb,
  DrbId,
  Outcome,
  ResourceRef,
  TenantId,
} from '@omne-harness/drb-contract'
import { done, unavailable, uncommitted, unread } from '../outcome.ts'
import { lineOf, NO_PORT, UNREAD, type DrbDependencies } from './context.ts'
import { leftWith, placesBy } from './guard.ts'

/** Ends the intents of the work a consumer is at on the DRBs its selection no longer reaches: what was written for them is removed at the next reconciling. One that handed its work on ends none. */
export async function pruneOutOfReach(
  deps: DrbDependencies,
  asker: Asker,
  consumer: string,
  selected: DrbId | null,
): Promise<Outcome<null>> {
  const following = await deps.store.following(asker.tenant)
  const live = await deps.store.live(asker.tenant)
  if (live.kind === 'unavailable' || following.kind === 'unavailable') return done(null)
  const followers = following.value.intents.flatMap(({ recipient }) =>
    recipient.kind === 'session' ? [recipient.consumer] : [],
  )
  if (followers.length === 0) return done(null)
  const at = await lineOf(deps, asker.tenant, consumer)
  if (at.kind === 'unavailable') return unavailable(at.reason)
  const { line, head } = at.value
  if (head !== consumer || !followers.includes(line)) return done(null)
  const tenant = new Map(live.value.map(drb => [drb.id, drb]))
  const reached = reach(tenant, selected === null ? null : { kind: DRB_KIND, identity: selected })
  const command = { kind: 'leave', consumer: line, reached, at: deps.clock.now() } as const
  await deps.store.subscription(asker.tenant, command)
  return done(null)
}

export async function pruneAround(
  deps: DrbDependencies,
  asker: Asker,
  changed: DrbId,
): Promise<void> {
  const { consumers } = deps.ports()
  const following = await deps.store.following(asker.tenant)
  if (consumers === undefined || following.kind === 'unavailable') return
  if (!following.value.intents.some(({ recipient }) => recipient.kind === 'session')) return
  const live = await deps.store.live(asker.tenant)
  if (live.kind === 'unavailable') return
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

/** One change at a time of what is attached in a tenant, from judging it till the session selected what it came to: no other change comes between the two. */
export const inTurn = <T>(deps: DrbDependencies, asker: Asker, run: () => Promise<T>): Promise<T> =>
  serially(deps, JSON.stringify(['attach', asker.tenant]), run)

async function stillWith(
  deps: DrbDependencies,
  asker: Asker,
  consumer: string,
  to: DrbId | null,
): Promise<ResourceRef | null> {
  if (to !== null) return { kind: DRB_KIND, identity: to }
  const selected = await deps.ports().consumers?.selected(asker.tenant, consumer)
  if (selected?.kind !== 'read') return null
  const { value } = selected
  if (value.kind === 'resource') return value.ref
  return value.kind === 'drb' ? { kind: DRB_KIND, identity: value.drb } : null
}

/** Brings the places kept for the work a consumer is at to what it selected: those for reading only that it left with a DRB are kept before the record says it left, and those the one at the work now may write are kept no more. One that is archived reaches nothing, and still selects what it selected. */
async function keepBy(
  deps: DrbDependencies,
  asker: Asker,
  consumer: string,
  left: readonly DrbId[],
  to: DrbId | null,
): Promise<Outcome<null>> {
  const live = await deps.store.live(asker.tenant)
  if (live.kind === 'unavailable') return unread(live)
  const tenant = new Map(live.value.map(drb => [drb.id, drb]))
  const now = placesBy(tenant, await stillWith(deps, asker, consumer, to))
  const put = leftWith(tenant, left, now)
  const at = await lineOf(deps, asker.tenant, consumer)
  if (at.kind === 'unavailable') return put.length === 0 ? done(null) : unavailable(at.reason)
  const { line, head } = at.value
  const kept = await deps.store.kept(asker.tenant, line)
  if (kept.kind === 'unavailable') return unread(kept)
  const written = new Set(head === consumer ? writtenIn(now).map(({ ref }) => placeOf(ref)) : [])
  const drop = kept.value.map(({ ref }) => ref).filter(ref => written.has(placeOf(ref)))
  if (put.length + drop.length === 0) return done(null)
  const answer = await deps.store.keep(asker.tenant, [{ consumers: [line], put, drop }])
  return answer.kind === 'committed' ? done(null) : uncommitted(answer)
}

/** Brings the record of who uses what to what the consumer reaches now: by state, so a change told twice is marked once and one not told is marked when it next comes. Answers those it left. */
export function reconcile(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  consumer: string,
  to: DrbId | null,
): Promise<Outcome<readonly DrbId[]>> {
  return serially(deps, JSON.stringify([asker.tenant, consumer]), async () => {
    const pruned = await pruneOutOfReach(deps, asker, consumer, to)
    if (pruned.kind !== 'done') return pruned
    const thought = await deps.store.usedBy(asker.tenant, consumer)
    if (thought.kind === 'unavailable') return unread(thought)
    const left = thought.value.filter(drb => drb !== to)
    const kept = await keepBy(deps, asker, consumer, left, to)
    if (kept.kind !== 'done') return kept
    const marks: [DrbId, Mark][] = left.map(drb => [drb, { kind: 'left', consumer }])
    if (to !== null && !thought.value.includes(to)) marks.push([to, { kind: 'used', consumer }])
    for (const [drb, what] of marks) {
      const answer = await deps.store.note(asker.tenant, { drb, by, at: deps.clock.now(), what })
      if (answer.kind !== 'committed') return uncommitted(answer)
    }
    return done(left)
  })
}

export type Unread = Readonly<{ drb: DrbId; reason: string }>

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
