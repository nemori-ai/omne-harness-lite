import { reach, reachedFrom, selectedDrb, DRB_KIND } from '@omne-harness/drb-contract'
import type {
  Actor,
  Asker,
  Consumer,
  Consumers,
  DrbId,
  Outcome,
  PortRead,
  TenantId,
} from '@omne-harness/drb-contract'
import { done, unavailable, uncommitted, unread } from '../outcome.ts'
import type { InUse } from '../store.ts'
import { graphOf, lineOf, NO_PORT, UNREAD, type DrbDependencies } from './context.ts'

/** Ends the intents of the work a consumer is at on the DRBs its selection no longer reaches: what was written for them is removed at the next reconciling. One that handed its work on ends none. */
export async function pruneOutOfReach(
  deps: DrbDependencies,
  asker: Asker,
  consumer: string,
  selected: DrbId | null,
): Promise<Outcome<null>> {
  const following = await deps.store.following(asker.tenant)
  if (following.kind === 'unavailable') return done(null)
  const followers = following.value.intents.flatMap(({ recipient }) =>
    recipient.kind === 'session' ? [recipient.consumer] : [],
  )
  if (followers.length === 0) return done(null)
  const at = await lineOf(deps, asker.tenant, consumer)
  if (at.kind === 'unavailable') return unavailable(at.reason)
  const { line, head } = at.value
  if (head !== consumer || !followers.includes(line)) return done(null)
  const graph = await graphOf(deps, asker.tenant, selected === null ? [] : [selected])
  if (graph.kind === 'unavailable') return done(null)
  const from = selected === null ? null : { kind: DRB_KIND, identity: selected }
  const reached = reach(graph.value, from)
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
  const graph = await graphOf(deps, asker.tenant, [changed])
  if (graph.kind === 'unavailable') return
  const using = await consumers.using(asker.tenant, reachedFrom(graph.value, changed))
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

async function worksIn(
  consumers: Consumers,
  tenant: TenantId,
  consumer: string,
): Promise<PortRead<DrbId | null>> {
  const stood = await consumers.stands(tenant, consumer)
  if (stood.kind === 'unavailable') return stood
  const { value } = stood
  const works = value.kind === 'there' && !value.archived
  return { kind: 'read', value: works ? selectedDrb(value.selected) : null }
}

/** Of the DRBs these consumers select, those that are in use: with them the ones hidden until somebody selects them again. */
async function openAmong(
  { store }: DrbDependencies,
  tenant: TenantId,
  inUse: readonly InUse[],
  using: readonly Consumer[],
): Promise<ReadonlySet<DrbId> | null> {
  const open = new Set(inUse.map(({ id }) => id))
  const others = [...new Set(using.map(({ drb }) => drb))].filter(drb => !open.has(drb))
  if (others.length === 0) return open
  const read = await store.around(tenant, others)
  if (read.kind === 'unavailable') return null
  for (const { id, life } of read.value) if (life.state === 'open') open.add(id)
  return open
}

export type Reconciled = Readonly<{
  unread: readonly Unread[]
  /** Who uses each DRB that is used, and since when each does nothing. Null: it cannot be told now. */
  using: ReadonlyMap<DrbId, readonly Consumer[]> | null
}>

/** The pass over a tenant: who the consumers port says uses each DRB, against who the record holds to. The port lists them at once and may lag behind one that has just chosen: where the two differ, that consumer is asked itself. */
export async function reconcileTenant(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  inUse: readonly InUse[],
): Promise<Reconciled> {
  const { consumers } = deps.ports()
  const none = (reason: string): Reconciled => ({
    unread: inUse.map(({ id }) => ({ drb: id, reason })),
    using: null,
  })
  if (consumers === undefined) return none(NO_PORT('consumers'))
  const listed = await consumers.using(asker.tenant, 'any')
  if (listed.kind === 'unavailable') return none(listed.reason)
  const open = await openAmong(deps, asker.tenant, inUse, listed.value)
  if (open === null) return none(UNREAD)
  const known = new Map(
    listed.value.filter(({ drb }) => open.has(drb)).map(each => [each.ref, each]),
  )
  const recorded = new Map<string, DrbId[]>()
  for (const { id, users } of inUse)
    for (const user of users) recorded.set(user, [...(recorded.get(user) ?? []), id])
  const unread: Unread[] = []
  for (const ref of new Set([...known.keys(), ...recorded.keys()])) {
    const listedIn = known.get(ref)?.drb ?? null
    const held = recorded.get(ref) ?? []
    if (held.length === (listedIn === null ? 0 : 1) && (listedIn === null || held[0] === listedIn))
      continue
    const at = listedIn ?? held[0]!
    const now = await worksIn(consumers, asker.tenant, ref)
    if (now.kind === 'unavailable') {
      unread.push({ drb: at, reason: `${ref}: ${now.reason}` })
      continue
    }
    if (now.value === null) known.delete(ref)
    else known.set(ref, { ref, drb: now.value, idleSince: known.get(ref)?.idleSince ?? null })
    const answer = await reconcile(deps, asker, by, ref, now.value)
    if (answer.kind !== 'done') unread.push({ drb: at, reason: `${ref}: ${answer.kind}` })
  }
  const using = new Map<DrbId, Consumer[]>()
  for (const each of known.values()) using.set(each.drb, [...(using.get(each.drb) ?? []), each])
  return { unread, using }
}
