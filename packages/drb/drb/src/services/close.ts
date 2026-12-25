import {
  admit,
  decideIdle,
  idleDue,
  reachedFrom,
  standingOf,
  titleOf,
  type Actor,
  type Asker,
  type Drb,
  type DrbId,
  type IdleFacts,
  type IdleSweep,
  type ImpactView,
  type Instant,
  type MemberId,
  type Outcome,
  type PendingSettle,
  type SettleKey,
  type SettleSweep,
  type TenantId,
  type Unsettled,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable, unread } from '../outcome.ts'
import { liveOf, NO_PORT, UNREAD, type DrbDependencies } from './context.ts'
import { impactOf } from './impact.ts'
import { ALREADY, close, settleMember, sleep, type Held } from './life.ts'
import { inTurn, reconcileTenant } from './reach.ts'
import { settlingOf } from './subscriptions.ts'
import { tend } from './tend.ts'

async function holdersOf(
  deps: DrbDependencies,
  tenant: TenantId,
  pending: readonly PendingSettle[],
): Promise<ReadonlyMap<DrbId, Drb | null> | null> {
  const live = await deps.store.live(tenant)
  if (live.kind === 'unavailable') return null
  const holders = new Map<DrbId, Drb | null>(live.value.map(drb => [drb.id, drb]))
  for (const { drb } of pending) {
    if (holders.has(drb)) continue
    const read = await deps.store.get(tenant, drb)
    if (read.kind === 'unavailable') return null
    holders.set(drb, read.value)
  }
  return holders
}

const memberOf = (drb: Drb | null | undefined, id: MemberId) =>
  drb?.definition.members.find(member => member.id === id)

function heldOf(pending: PendingSettle, drb: Drb | null | undefined): Held | undefined {
  const { ref, role } = pending
  if (ref !== undefined) return { ref, role: role ?? pending.member }
  const member = memberOf(drb, pending.member)
  return member === undefined ? undefined : { ref: member.ref, role: member.role.name }
}

async function retry(deps: DrbDependencies, asker: Asker): Promise<Outcome<SettleSweep>> {
  const all = await deps.store.allPending(asker.tenant)
  if (all.kind === 'unavailable') return unread(all)
  if (all.value.length === 0) return done({ settled: [], left: [] })
  const live = await liveOf(deps, asker)
  if (live.kind !== 'done') return live
  const holders = await holdersOf(deps, asker.tenant, all.value)
  if (holders === null) return unavailable(UNREAD)
  const settled: SettleKey[] = []
  const left: SettleSweep['left'][number][] = []
  for (const pending of all.value) {
    const { drb, member: id, event, since } = pending
    const key = { drb, member: id, event }
    const held = heldOf(pending, holders.get(drb))
    const reason =
      held === undefined
        ? 'its member is not in the DRB any more'
        : (await settleMember(deps, asker, live.value.asking, key, held, since)).left
    if (reason === null) settled.push(key)
    else left.push({ ...key, reason })
  }
  return done({ settled, left })
}

const shownAs = (drb: Drb | null | undefined) =>
  drb === null || drb === undefined ? '' : titleOf(drb.definition)

async function unsettled(
  deps: DrbDependencies,
  asker: Asker,
): Promise<Outcome<readonly Unsettled[]>> {
  const all = await deps.store.allPending(asker.tenant)
  if (all.kind === 'unavailable') return unread(all)
  const holders = await holdersOf(deps, asker.tenant, all.value)
  if (holders === null) return unavailable(UNREAD)
  const found = new Map<DrbId, { roles: Set<string>; since: Instant }>()
  for (const pending of all.value) {
    const { drb, member, since } = pending
    const role = heldOf(pending, holders.get(drb))?.role ?? member
    const seen = found.get(drb)
    if (seen === undefined) found.set(drb, { roles: new Set([role]), since })
    else {
      seen.roles.add(role)
      if (since < seen.since) seen.since = since
    }
  }
  return done(
    [...found].map(([drb, { roles, since }]) => ({
      drb,
      title: shownAs(holders.get(drb)) || drb,
      roles: [...roles],
      since,
    })),
  )
}

type Graph = ReadonlyMap<DrbId, Drb>

async function idleFacts(
  deps: DrbDependencies,
  asker: Asker,
  graph: Graph,
  drb: Drb,
): Promise<IdleFacts | string> {
  const { consumers } = deps.ports()
  if (consumers === undefined) return NO_PORT('consumers')
  const [users, touched] = await Promise.all([
    consumers.using(asker.tenant, reachedFrom(graph, drb.id)),
    deps.store.touched(asker.tenant, drb.id),
  ])
  if (users.kind === 'unavailable') return users.reason
  if (touched.kind === 'unavailable') return UNREAD
  return {
    policy: drb.definition.sleep,
    sleeping: standingOf(drb) === 'sleeping',
    users: users.value.map(each => each.idleSince),
    touched: touched.value ?? drb.createdAt,
    now: deps.clock.now(),
  }
}

const PASSED = { sleep: 'slept', wake: 'woke', release: 'released' } as const
const saidOf = (answer: Exclude<Outcome<unknown>, { kind: 'done' }>): string => {
  if (answer.kind === 'refused') return answer.refusal.reason
  return answer.kind === 'unknown' ? 'it is not known whether it was written' : answer.reason
}

/** Forgets the places for reading only that are kept for a consumer that is no longer there. */
async function forgetAbsent({ store, ports }: DrbDependencies, { tenant }: Asker): Promise<void> {
  const { consumers } = ports()
  const read = await store.keptFor(tenant)
  if (read.kind === 'unavailable' || consumers === undefined) return
  for (const consumer of read.value) {
    const stands = await consumers.stands(tenant, consumer)
    if (stands.kind !== 'read' || stands.value.kind !== 'absent') continue
    const kept = await store.kept(tenant, consumer)
    if (kept.kind === 'read')
      await store.keep(tenant, [
        { consumers: [consumer], put: [], drop: kept.value.map(each => each.ref) },
      ])
  }
}

/** Each DRB in use that sleeps when idle, or that sleeps now, takes one step of the idle table, and each only for one consumer one of its own; what cannot be read is left for the next pass. */
async function idle(deps: DrbDependencies, asker: Asker, by: Actor): Promise<Outcome<IdleSweep>> {
  const all = await deps.store.live(asker.tenant)
  if (all.kind === 'unavailable') return unread(all)
  const graph = new Map(all.value.map(drb => [drb.id, drb]))
  const swept = {
    slept: [] as DrbId[],
    woke: [] as DrbId[],
    released: [] as DrbId[],
    unread: [...(await reconcileTenant(deps, asker, by, all.value))],
  }
  const leave = (drb: DrbId, reason: string) => {
    if (!swept.unread.some(each => each.drb === drb && each.reason === reason))
      swept.unread.push({ drb, reason })
  }
  const dues: Instant[] = []
  let asleep = 0
  for (const drb of all.value) {
    if (drb.definition.onlyFor !== undefined) {
      const step = await tend(deps, asker, by, drb)
      if (step.kind !== 'done') leave(drb.id, saidOf(step))
      else if (step.value !== 'stay') swept[PASSED[step.value]].push(drb.id)
      continue
    }
    const standing = standingOf(drb)
    if (standing !== 'sleeping' && (standing !== 'awake' || drb.definition.sleep.kind !== 'idle'))
      continue
    const facts = await idleFacts(deps, asker, graph, drb)
    if (typeof facts === 'string') {
      leave(drb.id, facts)
      continue
    }
    const step = decideIdle(facts)
    const answer =
      step === 'stay'
        ? null
        : await sleep(deps, asker, by, drb.id, step === 'sleep' ? 'sleeping' : 'awake')
    if (answer !== null && answer.kind !== 'done') {
      leave(drb.id, `the ${step} answered ${answer.kind}`)
      continue
    }
    if (step !== 'stay') (step === 'sleep' ? swept.slept : swept.woke).push(drb.id)
    const sleeping = step === 'stay' ? facts.sleeping : step === 'sleep'
    const due = idleDue({ ...facts, sleeping })
    if (due !== null) dues.push(due)
    if (sleeping) asleep += 1
  }
  await forgetAbsent(deps, asker)
  await settlingOf(deps).settle(asker.tenant)
  const due = dues.reduce<Instant | null>(
    (early, each) => (early === null || each < early ? each : early),
    null,
  )
  return done({ ...swept, due, asleep })
}

export function createClose(deps: DrbDependencies) {
  const { store } = deps

  return {
    async impact(
      asker: Asker,
      id: DrbId,
      action: 'release' | 'delete',
    ): Promise<Outcome<ImpactView>> {
      const read = await store.get(asker.tenant, id)
      if (read.kind === 'unavailable') return unread(read)
      const admission = admit('impact', standingOf(read.value ?? undefined))
      if (admission.kind === 'refused') return refused(admission.refusal)
      if (admission.kind === 'idempotent' && action === 'release')
        return refused(ALREADY('released'))
      return impactOf(deps, asker, id, action, read.value?.life.state === 'open')
    },
    release: (asker: Asker, by: Actor, id: DrbId, basis: string) =>
      inTurn(deps, asker, () => close(deps, 'release', asker, by, id, basis)),
    delete: (asker: Asker, by: Actor, id: DrbId, basis: string) =>
      inTurn(deps, asker, () => close(deps, 'delete', asker, by, id, basis)),
    sleep: (asker: Asker, by: Actor, id: DrbId) => sleep(deps, asker, by, id, 'sleeping'),
    wake: (asker: Asker, by: Actor, id: DrbId) => sleep(deps, asker, by, id, 'awake'),
    idle: (asker: Asker, by: Actor) => idle(deps, asker, by),
    retry: (asker: Asker) => retry(deps, asker),
    unsettled: (asker: Asker) => unsettled(deps, asker),
  }
}
