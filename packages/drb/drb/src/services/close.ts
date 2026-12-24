import type { Outcome, ImpactView, Closed, IdleSweep, PortRead } from '@omne-harness/drb-contract'
import type { PendingSettle, SettleKey, SettleSweep, Unsettled } from '@omne-harness/drb-contract'
import { createHash } from 'node:crypto'
import {
  admit,
  canonicalImpact,
  decideIdle,
  DRB_KIND,
  idleDue,
  reachedFrom,
  refusal,
  standingOf,
  titleOf,
  type Actor,
  type Asker,
  type Drb,
  type DrbId,
  type IdleFacts,
  type Impact,
  type Instant,
  type Member,
  type MemberCheck,
  type MemberId,
  type ResourceRef,
  type Settled,
  type SettleEvent,
  type TenantId,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable, uncommitted, unread } from '../outcome.ts'
import type { Asking } from '../asking.ts'
import { liveOf, NO_PORT, type DrbDependencies } from './context.ts'
import { reconcileTenant } from './reach.ts'
import { recordsOf } from './records.ts'
import { settlingOf } from './subscriptions.ts'

const STAYS = ['成员本身：它们指向的东西不动', '各会话的记录，以及经它发出的调用的结局']
const digest = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`
const ALREADY = (how: string) =>
  refusal(`already-${how}`, `this DRB is ${how} already`, 'nothing is left to do')

type Operations = Extract<
  Awaited<ReturnType<DrbDependencies['store']['operations']>>,
  { kind: 'read' }
>['value']

/** The calls its operations made, and the operations whose call is not known. */
function tracked(operations: Operations) {
  const made = operations.flatMap(({ call }) => (call === null || call === 'none' ? [] : [call]))
  const blind = operations
    .filter(({ call }) => call === null)
    .map(({ seq }) => `operation #${String(seq)}`)
  return { made, blind }
}

const NOTHING = { kind: 'read' as const, value: [] }
const UNREAD = 'the DRB storage cannot be read now'
type Standing = Omit<Impact, 'unsettled'> & Readonly<{ calls: readonly string[] }>

// A port the deployment does not adapt adds nothing; one it adapts and cannot read makes all of this unknown.
async function standingAt(
  deps: DrbDependencies,
  asker: Asker,
  id: DrbId,
  made: readonly string[],
): Promise<PortRead<Standing>> {
  const { consumers, subscriptions, schedules, programCalls } = deps.ports()
  const all = await deps.store.live(asker.tenant)
  if (all.kind === 'unavailable') return { kind: 'unavailable', reason: UNREAD }
  const reached = reachedFrom(new Map(all.value.map(drb => [drb.id, drb])), id)
  const [users, subscribers, intending, live] = await Promise.all([
    consumers?.using(asker.tenant, reached) ?? NOTHING,
    subscriptions?.of(asker.tenant, id) ?? NOTHING,
    schedules?.intending(asker.tenant, id) ?? NOTHING,
    made.length === 0 ? NOTHING : (programCalls?.unsettled(asker, made) ?? NOTHING),
  ])
  if (users.kind === 'unavailable') return users
  if (subscribers.kind === 'unavailable') return subscribers
  if (intending.kind === 'unavailable') return intending
  if (live.kind === 'unavailable') return live
  const value = {
    users: users.value.map(each => each.ref),
    subscribers: subscribers.value,
    schedules: intending.value,
    calls: live.value,
  }
  return { kind: 'read', value }
}

/** What ends a DRB: the impact with its basis, the release and the delete that hold only on that basis, sleep and wake. */
async function impactOf(
  deps: DrbDependencies,
  asker: Asker,
  id: DrbId,
  action: 'release' | 'delete',
  open: boolean,
): Promise<Outcome<ImpactView>> {
  const [operations, records] = await Promise.all([
    deps.store.operations(asker.tenant, id),
    recordsOf(deps.store, asker.tenant, id),
  ])
  if (operations.kind === 'unavailable') return unread(operations)
  if (records.kind === 'unavailable') return unread(records)
  const { made, blind } = tracked(operations.value)
  const standing = await standingAt(deps, asker, id, made)
  if (standing.kind === 'unavailable') return unavailable(standing.reason)
  const { calls, ...rest } = standing.value
  const impact: Impact = { ...rest, unsettled: [...calls, ...blind] }
  const basis = digest(`${id}\n${canonicalImpact(action, impact)}`)
  const seenSeq = records.value.at(-1)?.seq ?? 0
  return done({ action, open, impact, basis, stays: STAYS, seenSeq, calls })
}

type Held = Readonly<{ ref: ResourceRef; role: string }>

type Settling = Readonly<{ left: string | null; settled: Settled | undefined }>
async function settleMember(
  deps: DrbDependencies,
  asker: Asker,
  asking: Asking,
  key: SettleKey,
  held: Held,
  since: Instant,
): Promise<Settling> {
  const kind = asking.kind(held.ref)
  const settled = await (async () => kind?.settle(held.ref, key.event, key.drb, asker))().catch(
    () => undefined,
  )
  if (settled?.state === 'done') {
    const dropped = await deps.store.pending(asker.tenant, { kind: 'drop', ...key })
    return {
      left: dropped.kind === 'committed' ? null : 'the DRB storage did not drop it',
      settled,
    }
  }
  const reason =
    kind === null
      ? `no resource kind "${held.ref.kind}" is there now`
      : (settled?.reason ?? 'its kind did not answer')
  const pending = { ...key, since, reason, ref: held.ref, role: held.role }
  await deps.store.pending(asker.tenant, { kind: 'put', pending })
  return { left: reason, settled }
}

function checkOf(member: Member, { left, settled }: Settling): MemberCheck {
  const head = { member: member.id, role: member.role.name }
  if (settled?.state !== 'done') return { ...head, verified: false, note: left ?? 'not checked' }
  if (settled.verified === true) return { ...head, verified: true }
  const note = settled.note ?? 'its kind does not say whether it checked'
  return { ...head, verified: false, note }
}

/** Lets the kind of each member finish what the event asks; what does not finish is kept as pending with the member's ref and role, so a retry finds it after a delete too, and keeps the time it was first kept. */
async function settle(
  deps: DrbDependencies,
  asker: Asker,
  drb: Drb,
  event: SettleEvent,
): Promise<Readonly<{ unfinished: readonly string[]; checks: readonly MemberCheck[] }>> {
  const live = await liveOf(deps, asker)
  const members = drb.definition.members.filter(member => member.ref.kind !== DRB_KIND)
  if (live.kind !== 'done') {
    const note = 'the DRB storage cannot be read now'
    return {
      unfinished: drb.definition.members.map(member => member.role.name),
      checks: members.map(each => ({
        member: each.id,
        role: each.role.name,
        verified: false,
        note,
      })),
    }
  }
  const unfinished: string[] = []
  const checks: MemberCheck[] = []
  for (const member of members) {
    const key = { drb: drb.id, member: member.id, event }
    const held = { ref: member.ref, role: member.role.name }
    const done = await settleMember(deps, asker, live.value.asking, key, held, deps.clock.now())
    if (done.left !== null) unfinished.push(member.role.name)
    checks.push(checkOf(member, done))
  }
  return { unfinished, checks }
}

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

const already = (action: 'release' | 'delete') =>
  refused(ALREADY(action === 'release' ? 'released' : 'deleted'))

type Admitted = Readonly<{ kind: 'admitted'; before: Drb | null; view: ImpactView | undefined }>

/** The DRB as it stands, and its impact now when it is still open: what the close is judged against. */
async function admitted(
  deps: DrbDependencies,
  action: 'release' | 'delete',
  asker: Asker,
  id: DrbId,
): Promise<Admitted | Outcome<never>> {
  const before = await deps.store.get(asker.tenant, id)
  if (before.kind === 'unavailable') return unread(before)
  const admission = admit(action, standingOf(before.value ?? undefined))
  if (admission.kind === 'refused') return refused(admission.refusal)
  if (admission.kind === 'idempotent') return already(action)
  if (before.value?.life.state !== 'open')
    return { kind: 'admitted', before: before.value, view: undefined }
  const now = await impactOf(deps, asker, id, action, true)
  return now.kind === 'done' ? { kind: 'admitted', before: before.value, view: now.value } : now
}

const UNSEEN = { basis: '', seenSeq: 0, impact: { unsettled: [] as readonly string[] } }

async function close(
  deps: DrbDependencies,
  action: 'release' | 'delete',
  asker: Asker,
  by: Actor,
  id: DrbId,
  confirmed: string,
): Promise<Outcome<Closed>> {
  const ready = await admitted(deps, action, asker, id)
  if (ready.kind !== 'admitted') return ready
  const { basis, seenSeq, impact } = ready.view ?? UNSEEN
  const answer = await deps.store.close(asker.tenant, {
    action,
    id,
    confirmed: ready.view === undefined ? '' : confirmed,
    current: basis,
    seenSeq,
    unsettled: impact.unsettled,
    by,
    at: deps.clock.now(),
  })
  if (answer.kind !== 'committed') return uncommitted(answer)
  const result = answer.value
  if (result.kind === 'already') return already(action)
  if (result.kind === 'refused') {
    const detail = result.basis === undefined ? {} : { detail: { basis: result.basis } }
    return refused({ ...result.refusal, ...detail })
  }
  const pending = result.wasOpen
    ? (await settle(deps, asker, result.before, action)).unfinished
    : []
  return done({ drb: result.drb, pending })
}

async function sleep(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  id: DrbId,
  to: 'sleeping' | 'awake',
): Promise<Outcome<Closed>> {
  const answer = await deps.store.sleep(asker.tenant, { id, to, by, at: deps.clock.now() })
  if (answer.kind !== 'committed') return uncommitted(answer)
  if (answer.value.kind === 'refused') return refused(answer.value.refusal)
  const { drb, kind } = answer.value
  if (kind !== 'changed') return done({ drb, pending: [] })
  if (to === 'sleeping')
    return done({ drb, pending: (await settle(deps, asker, drb, 'sleep')).unfinished })
  await settlingOf(deps).refresh(asker, id)
  const { unfinished, checks } = await settle(deps, asker, drb, 'wake')
  const what = { kind: 'checked', members: checks } as const
  await deps.store.note(asker.tenant, { drb: id, by, at: deps.clock.now(), what })
  return done({ drb, pending: unfinished })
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

/** Each DRB in use that sleeps when idle, or that sleeps now, takes one step of the idle table; what cannot be read is left for the next pass. */
async function idle(deps: DrbDependencies, asker: Asker, by: Actor): Promise<Outcome<IdleSweep>> {
  const all = await deps.store.live(asker.tenant)
  if (all.kind === 'unavailable') return unread(all)
  const graph = new Map(all.value.map(drb => [drb.id, drb]))
  const swept = {
    slept: [] as DrbId[],
    woke: [] as DrbId[],
    unread: [...(await reconcileTenant(deps, asker, by, all.value))],
  }
  const dues: Instant[] = []
  let asleep = 0
  for (const drb of all.value) {
    const standing = standingOf(drb)
    if (standing !== 'sleeping' && (standing !== 'awake' || drb.definition.sleep.kind !== 'idle'))
      continue
    const facts = await idleFacts(deps, asker, graph, drb)
    if (typeof facts === 'string') {
      if (!swept.unread.some(each => each.drb === drb.id && each.reason === facts))
        swept.unread.push({ drb: drb.id, reason: facts })
      continue
    }
    const step = decideIdle(facts)
    const answer =
      step === 'stay'
        ? null
        : await sleep(deps, asker, by, drb.id, step === 'sleep' ? 'sleeping' : 'awake')
    if (answer !== null && answer.kind !== 'done') {
      swept.unread.push({ drb: drb.id, reason: `the ${step} answered ${answer.kind}` })
      continue
    }
    if (step !== 'stay') (step === 'sleep' ? swept.slept : swept.woke).push(drb.id)
    const sleeping = step === 'stay' ? facts.sleeping : step === 'sleep'
    const due = idleDue({ ...facts, sleeping })
    if (due !== null) dues.push(due)
    if (sleeping) asleep += 1
  }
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
