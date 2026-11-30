import { createHash } from 'node:crypto'
import {
  admit,
  canonicalImpact,
  DRB_KIND,
  refusal,
  standingOf,
  type Actor,
  type Asker,
  type Drb,
  type DrbId,
  type Impact,
  type SettleEvent,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable, uncommitted, unread, type Outcome } from '../outcome.ts'
import type { PortRead } from '../ports.ts'
import { liveOf, NO_PORT, type DrbDependencies } from './context.ts'

export type ImpactView = Readonly<{
  action: 'release' | 'delete'
  impact: Impact
  /** What the person confirms: the digest of the impact in its canonical text. */
  basis: string
  /** What stays as it is, said in words. */
  stays: readonly string[]
  seenSeq: number
  /** The calls among `impact.unsettled` that Tool names; the rest are operations whose call is not known. */
  calls: readonly string[]
}>
export type Closed = Readonly<{ drb: Drb; pending: readonly string[] }>

const RECORDS = 100_000
const STAYS = [
  'the members themselves: what they point to is not touched',
  'the records of the sessions and the outcomes of the calls made through it',
]
const digest = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`
const ALREADY = (how: string) =>
  refusal(`already-${how}`, `this DRB is ${how} already`, 'nothing is left to do')

/** What ends a DRB: the impact with its basis, the release and the delete that hold only on that basis, sleep and wake. */
async function impactOf(
  deps: DrbDependencies,
  asker: Asker,
  id: DrbId,
  action: 'release' | 'delete',
): Promise<Outcome<ImpactView>> {
  const { consumers, subscriptions, schedules, programCalls } = deps.ports()
  const [operations, records] = await Promise.all([
    deps.store.operations(asker.tenant, id),
    deps.store.records(asker.tenant, id, 0, RECORDS),
  ])
  if (operations.kind === 'unavailable') return unread(operations)
  if (records.kind === 'unavailable') return unread(records)
  const made = operations.value.flatMap(({ call }) =>
    call === null || call === 'none' ? [] : [call],
  )
  const blind = operations.value
    .filter(({ call }) => call === null)
    .map(({ seq }) => `operation #${String(seq)}`)
  const none = <T>(name: string): PortRead<T> => ({ kind: 'unavailable', reason: NO_PORT(name) })
  const [users, subscribers, intending, live] = await Promise.all([
    consumers?.using(asker.tenant, id) ?? none<readonly { ref: string }[]>('consumers'),
    subscriptions?.of(asker.tenant, id) ?? { kind: 'read' as const, value: [] },
    schedules?.intending(asker.tenant, id) ?? { kind: 'read' as const, value: [] },
    made.length === 0
      ? { kind: 'read' as const, value: [] }
      : (programCalls?.unsettled(asker.tenant, made) ?? none<readonly string[]>('program-calls')),
  ])
  for (const read of [users, subscribers, intending, live])
    if (read.kind === 'unavailable') return unavailable(read.reason)
  const read = <T>(port: PortRead<T>) => (port as Extract<PortRead<T>, { kind: 'read' }>).value
  const calls = read(live)
  const impact: Impact = {
    users: read(users).map(each => each.ref),
    subscribers: read(subscribers),
    schedules: read(intending),
    unsettled: [...calls, ...blind],
  }
  const basis = digest(`${id}\n${canonicalImpact(action, impact)}`)
  return done({
    action,
    impact,
    basis,
    stays: STAYS,
    seenSeq: records.value.at(-1)?.seq ?? 0,
    calls,
  })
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

async function close(
  deps: DrbDependencies,
  action: 'release' | 'delete',
  asker: Asker,
  by: Actor,
  id: DrbId,
  confirmed: string,
): Promise<Outcome<Closed>> {
  const before = await deps.store.get(asker.tenant, id)
  if (before.kind === 'unavailable') return unread(before)
  const admission = admit(action, standingOf(before.value ?? undefined))
  if (admission.kind === 'refused') return refused(admission.refusal)
  if (admission.kind === 'idempotent')
    return refused(ALREADY(action === 'release' ? 'released' : 'deleted'))
  const open = before.value?.life.state === 'open'
  const now = open ? await impactOf(deps, asker, id, action) : null
  if (now !== null && now.kind !== 'done') return now
  const view = now?.value
  const answer = await deps.store.close(asker.tenant, {
    action,
    id,
    confirmed: view === undefined ? '' : confirmed,
    current: view?.basis ?? '',
    seenSeq: view?.seenSeq ?? 0,
    unsettled: view?.calls ?? [],
    by,
    at: deps.clock.now(),
  })
  if (answer.kind !== 'committed') return uncommitted(answer)
  const result = answer.value
  if (result.kind === 'already')
    return refused(ALREADY(action === 'release' ? 'released' : 'deleted'))
  if (result.kind === 'refused')
    return refused(
      result.basis === undefined
        ? result.refusal
        : { ...result.refusal, detail: { basis: result.basis } },
    )
  const pending = result.wasOpen ? await settle(deps, asker, before.value as Drb, action) : []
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
      return impactOf(deps, asker, id, action)
    },
    release: (asker: Asker, by: Actor, id: DrbId, basis: string) =>
      close(deps, 'release', asker, by, id, basis),
    delete: (asker: Asker, by: Actor, id: DrbId, basis: string) =>
      close(deps, 'delete', asker, by, id, basis),
    sleep: (asker: Asker, by: Actor, id: DrbId) => sleep(deps, asker, by, id, 'sleeping'),
    wake: (asker: Asker, by: Actor, id: DrbId) => sleep(deps, asker, by, id, 'awake'),
  }
}
