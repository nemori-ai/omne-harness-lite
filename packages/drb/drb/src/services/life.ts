import {
  admit,
  DRB_KIND,
  keepsOf,
  readsOnly,
  refusal,
  standingOf,
  type Actor,
  type Asker,
  type Closed,
  type Drb,
  type DrbId,
  type Impact,
  type ImpactView,
  type Instant,
  type Member,
  type MemberCheck,
  type Outcome,
  type ResourceRef,
  type Settled,
  type SettleEvent,
  type SettleKey,
} from '@omne-harness/drb-contract'
import type { Asking } from '../asking.ts'
import { done, refused, uncommitted, unread } from '../outcome.ts'
import type { CloseCommand, CloseResult } from '../transactions/close.ts'
import { liveOf, UNREAD, type DrbDependencies } from './context.ts'
import { keptByLine, placesUnder } from './guard.ts'
import { impactOf } from './impact.ts'
import { settlingOf } from './subscriptions.ts'

export const ALREADY = (how: string) =>
  refusal(`already-${how}`, `this DRB is ${how} already`, 'nothing is left to do')

export type Held = Readonly<{ ref: ResourceRef; role: string }>

type Settling = Readonly<{ left: string | null; settled: Settled | undefined }>
export async function settleMember(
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
export async function settle(
  deps: DrbDependencies,
  asker: Asker,
  drb: Drb,
  event: SettleEvent,
): Promise<Readonly<{ unfinished: readonly string[]; checks: readonly MemberCheck[] }>> {
  const live = await liveOf(deps, asker)
  const members = drb.definition.members.filter(member => member.ref.kind !== DRB_KIND)
  if (live.kind !== 'done') {
    const note = UNREAD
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

const NOBODY: Pick<Impact, 'unsettled' | 'users'> = { unsettled: [], users: [] }
const UNSEEN = { basis: '', seenSeq: 0, impact: NOBODY }

export async function close(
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
  const live = await liveOf(deps, asker)
  if (live.kind !== 'done') return live
  const { asking, tenant } = live.value
  const held = impact.users.length === 0 ? [] : await placesUnder(asking, tenant, id)
  const reading = held.filter(each => readsOnly(each.ref))
  const keeps = await keptByLine(deps, asker, keepsOf(impact.users, reading, []))
  if (keeps.kind !== 'done') return keeps
  const answer = await deps.store.close(asker.tenant, {
    action,
    id,
    confirmed: ready.view === undefined ? '' : confirmed,
    current: basis,
    seenSeq,
    unsettled: impact.unsettled,
    keeps: keeps.value,
    by,
    at: deps.clock.now(),
  })
  return answer.kind === 'committed'
    ? closed(deps, asker, action, answer.value)
    : uncommitted(answer)
}

/** What is left to do once a close was committed: the kinds of its members finish. */
export async function closed(
  deps: DrbDependencies,
  asker: Asker,
  action: 'release' | 'delete',
  result: CloseResult,
): Promise<Outcome<Closed>> {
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

/** The release of a DRB nobody uses any more, over the impact as it was read: it holds only while that is so. */
export const releaseUnused = (
  { clock }: DrbDependencies,
  by: Actor,
  id: DrbId,
  { basis, seenSeq, impact }: ImpactView,
): CloseCommand => ({
  action: 'release',
  id,
  confirmed: basis,
  current: basis,
  seenSeq,
  unsettled: impact.unsettled,
  unused: true,
  keeps: [],
  by,
  at: clock.now(),
})

export async function sleep(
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
