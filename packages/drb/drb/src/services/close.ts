import {
  admit,
  decideIdle,
  decideOnlyFor,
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
import type { InUse } from '../store.ts'
import { done, refused, unavailable, unread } from '../outcome.ts'
import { graphOf, liveOf, NO_PORT, UNREAD, type DrbDependencies } from './context.ts'
import { impactOf } from './impact.ts'
import { ALREADY, close, settleMember, sleep, type Held } from './life.ts'
import { reconcileTenant, type Reconciled } from './reach.ts'
import { settlingOf } from './subscriptions.ts'
import { tend } from './tend.ts'

async function holdersOf(
  deps: DrbDependencies,
  tenant: TenantId,
  pending: readonly PendingSettle[],
): Promise<ReadonlyMap<DrbId, Drb | null> | null> {
  const holders = new Map<DrbId, Drb | null>()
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
  const live = await liveOf(deps, asker, [])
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

const PASSED = { sleep: 'slept', hide: 'slept', wake: 'woke' } as const
const saidOf = (answer: Exclude<Outcome<unknown>, { kind: 'done' }>): string => {
  if (answer.kind === 'refused') return answer.refusal.reason
  return answer.kind === 'unknown' ? 'it is not known whether it was written' : answer.reason
}

/** Every DRB in use, light. Null: they cannot be read. */
async function allInUse(
  { store }: DrbDependencies,
  tenant: TenantId,
): Promise<readonly InUse[] | null> {
  const all: InUse[] = []
  for (;;) {
    const page = await store.inUse(tenant, all.at(-1)?.id ?? null)
    if (page.kind === 'unavailable') return null
    if (page.value.length === 0) return all
    all.push(...page.value)
  }
}

type Using = NonNullable<Reconciled['using']>
type Step = Readonly<{ moved: 'slept' | 'woke' | null; due: Instant | null; asleep: boolean }>

/** The DRBs only for one consumer that stand otherwise than who uses them asks for, with those selected again that were hidden. */
async function standingWrong(
  { ports, store }: DrbDependencies,
  tenant: TenantId,
  inUse: readonly InUse[],
  using: Using,
): Promise<readonly DrbId[] | string> {
  const own = inUse.filter(each => each.onlyFor)
  const listed = new Set(inUse.map(({ id }) => id))
  const again = [...using.keys()].filter(id => !listed.has(id))
  const left = own.filter(({ id }) => !using.has(id))
  if (left.length === 0)
    return [...own.filter(({ sleeping }) => sleeping).map(({ id }) => id), ...again]
  const [kept, owing] = [await ports().consumers?.kept(tenant, 'any'), await store.outbox(tenant)]
  if (kept?.kind !== 'read') return kept?.reason ?? NO_PORT('consumers')
  if (owing.kind === 'unavailable') return UNREAD
  const owed = new Set(owing.value.flatMap(item => (item.kind === 'select' ? [item.drb] : [])))
  const wrong = own.filter(({ id, sleeping }) => {
    const stands = { works: using.has(id), kept: kept.value.has(id), owed: owed.has(id) }
    return decideOnlyFor({ ...stands, sleeping, unused: false }) !== 'stay'
  })
  return [...wrong.map(({ id }) => id), ...again]
}

/** Each DRB people named that sleeps when idle, or that sleeps now, takes one step of the idle table. */
async function idleStep(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  graph: ReadonlyMap<DrbId, Drb>,
  drb: Drb,
  using: Using,
): Promise<Step | string> {
  const touched = await deps.store.touched(asker.tenant, drb.id)
  if (touched.kind === 'unavailable') return UNREAD
  const users = reachedFrom(graph, drb.id).flatMap(id => using.get(id) ?? [])
  const facts: IdleFacts = {
    policy: drb.definition.sleep,
    sleeping: standingOf(drb) === 'sleeping',
    users: users.map(each => each.idleSince),
    touched: touched.value ?? drb.createdAt,
    now: deps.clock.now(),
  }
  const step = decideIdle(facts)
  if (step === 'stay') return { moved: null, due: idleDue(facts), asleep: facts.sleeping }
  const sleeping = step === 'sleep'
  const answer = await sleep(deps, asker, by, drb.id, sleeping ? 'sleeping' : 'awake')
  if (answer.kind !== 'done') return `the ${step} answered ${answer.kind}`
  const due = idleDue({ ...facts, sleeping })
  return { moved: sleeping ? 'slept' : 'woke', due, asleep: sleeping }
}

type Leave = (drb: DrbId, reason: string) => void

/** The steps of the DRBs only for one consumer. */
async function tendAll(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  inUse: readonly InUse[],
  using: Using,
  leave: Leave,
): Promise<readonly (readonly [DrbId, 'slept' | 'woke'])[]> {
  const moved: [DrbId, 'slept' | 'woke'][] = []
  const wrong = await standingWrong(deps, asker.tenant, inUse, using)
  if (typeof wrong === 'string') {
    for (const { id, onlyFor } of inUse) if (onlyFor) leave(id, wrong)
    return moved
  }
  for (const id of wrong) {
    const read = await deps.store.get(asker.tenant, id)
    const step =
      read.kind === 'unavailable'
        ? unread(read)
        : read.value === null
          ? done('stay' as const)
          : await tend(deps, asker, by, read.value)
    if (step.kind !== 'done') leave(id, saidOf(step))
    else if (step.value !== 'stay') moved.push([id, PASSED[step.value]])
  }
  return moved
}

/** One pass over the DRBs in use: each takes the step that who uses it asks for; what cannot be read is left for the next pass. Only those that may take one are read whole. */
async function idle(deps: DrbDependencies, asker: Asker, by: Actor): Promise<Outcome<IdleSweep>> {
  const { tenant } = asker
  const all = await allInUse(deps, tenant)
  if (all === null) return unavailable(UNREAD)
  const { unread: left, using } = await reconcileTenant(deps, asker, by, all)
  const swept = { slept: [] as DrbId[], woke: [] as DrbId[], unread: [...left] }
  const leave: Leave = (drb, reason) => void swept.unread.push({ drb, reason })
  const unknown = new Set(left.map(({ drb }) => drb))
  const inUse = all.filter(({ id }) => using !== null && !unknown.has(id))
  if (using !== null)
    for (const [id, how] of await tendAll(deps, asker, by, inUse, using, leave)) swept[how].push(id)
  const idling = inUse.filter(each => !each.onlyFor && (each.sleeping || each.idles))
  const ids = idling.map(({ id }) => id)
  const graph = await graphOf(deps, tenant, ids)
  const dues: Instant[] = []
  let asleep = all.filter(each => !each.onlyFor && each.sleeping && !ids.includes(each.id)).length
  for (const id of ids) {
    const drb = graph.kind === 'read' ? graph.value.get(id) : null
    if (drb === undefined) continue
    const step =
      graph.kind === 'unavailable' || drb === null
        ? UNREAD
        : await idleStep(deps, asker, by, graph.value, drb, using ?? new Map())
    if (typeof step === 'string') {
      leave(id, step)
      continue
    }
    if (step.moved !== null) swept[step.moved].push(id)
    if (step.due !== null) dues.push(step.due)
    if (step.asleep) asleep += 1
  }
  await settlingOf(deps).settle(tenant)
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
      close(deps, 'release', asker, by, id, basis),
    delete: (asker: Asker, by: Actor, id: DrbId, basis: string) =>
      close(deps, 'delete', asker, by, id, basis),
    sleep: (asker: Asker, by: Actor, id: DrbId) => sleep(deps, asker, by, id, 'sleeping'),
    wake: (asker: Asker, by: Actor, id: DrbId) => sleep(deps, asker, by, id, 'awake'),
    idle: (asker: Asker, by: Actor) => idle(deps, asker, by),
    retry: (asker: Asker) => retry(deps, asker),
    unsettled: (asker: Asker) => unsettled(deps, asker),
  }
}
