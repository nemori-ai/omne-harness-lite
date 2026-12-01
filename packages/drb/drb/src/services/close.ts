import type { Outcome, ImpactView, Closed, IdleSweep, PortRead } from '@omne-harness/drb-contract'
import { createHash } from 'node:crypto'
import {
  admit,
  canonicalImpact,
  decideIdle,
  DRB_KIND,
  reachedFrom,
  refusal,
  standingOf,
  type Actor,
  type Asker,
  type Drb,
  type DrbId,
  type IdleFacts,
  type Impact,
  type SettleEvent,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable, uncommitted, unread } from '../outcome.ts'
import { liveOf, NO_PORT, type DrbDependencies } from './context.ts'

const RECORDS = 100_000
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
    deps.store.records(asker.tenant, id, 0, RECORDS),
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

/** Lets the kind of each member finish what the event asks; what does not finish is kept as pending and named. */
async function settle(
  deps: DrbDependencies,
  asker: Asker,
  drb: Drb,
  event: SettleEvent,
): Promise<readonly string[]> {
  const live = await liveOf(deps, asker)
  if (live.kind !== 'done') return drb.definition.members.map(member => member.role.name)
  const unfinished: string[] = []
  for (const member of drb.definition.members) {
    if (member.ref.kind === DRB_KIND) continue
    const kind = live.value.asking.kind(member.ref)
    const settled = await (async () => kind?.settle(member.ref, event, drb.id, asker))().catch(
      () => undefined,
    )
    const key = { drb: drb.id, member: member.id, event }
    if (settled?.state === 'done') {
      await deps.store.pending(asker.tenant, { kind: 'drop', ...key })
      continue
    }
    const reason = settled === undefined ? 'its kind did not answer' : settled.reason
    await deps.store.pending(asker.tenant, {
      kind: 'put',
      pending: { ...key, since: deps.clock.now(), reason },
    })
    unfinished.push(member.role.name)
  }
  return unfinished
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

const UNSEEN = { basis: '', seenSeq: 0, calls: [] as readonly string[] }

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
  const { basis, seenSeq, calls } = ready.view ?? UNSEEN
  const answer = await deps.store.close(asker.tenant, {
    action,
    id,
    confirmed: ready.view === undefined ? '' : confirmed,
    current: basis,
    seenSeq,
    unsettled: calls,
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
  const pending = result.wasOpen ? await settle(deps, asker, ready.before as Drb, action) : []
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
  const event = to === 'sleeping' ? 'sleep' : 'wake'
  return done({ drb, pending: kind === 'changed' ? await settle(deps, asker, drb, event) : [] })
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
    unread: [] as IdleSweep['unread'][number][],
  }
  for (const drb of all.value) {
    const standing = standingOf(drb)
    if (standing !== 'sleeping' && (standing !== 'awake' || drb.definition.sleep.kind !== 'idle'))
      continue
    const facts = await idleFacts(deps, asker, graph, drb)
    if (typeof facts === 'string') {
      swept.unread.push({ drb: drb.id, reason: facts })
      continue
    }
    const step = decideIdle(facts)
    if (step === 'stay') continue
    const answer = await sleep(deps, asker, by, drb.id, step === 'sleep' ? 'sleeping' : 'awake')
    if (answer.kind === 'done') (step === 'sleep' ? swept.slept : swept.woke).push(drb.id)
    else swept.unread.push({ drb: drb.id, reason: `the ${step} answered ${answer.kind}` })
  }
  return done(swept)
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
  }
}
