import {
  admit,
  aggregate,
  canonicalIntent,
  refusal,
  standingOf,
  DRB_KIND,
  type Actor,
  type Aggregate,
  type Asker,
  type Availability,
  type Change,
  type ChangesAnswer,
  type Drb,
  type DrbId,
  type Json,
  type Member,
  type MemberId,
  type RecordEntry,
  type Resolved,
  type ResourceRef,
  type Role,
  type SleepPolicy,
  type Standing,
} from '@omne-harness/drb-contract'
import type { Asking } from '../asking.ts'
import { done, refused, unavailable, uncommitted, unread, type Outcome } from '../outcome.ts'
import type { Consumer, PortRead } from '../ports.ts'
import type { ListQuery } from '../store.ts'
import type { PendingSettle } from '../txn.ts'
import { liveOf, NO_PORT, type DrbDependencies } from './context.ts'

export type OperationView = Readonly<{
  name: string
  summary: string
  parameters: Json
  effect: 'internal' | 'external'
  conditions: readonly string[]
}>
export type MemberView = Readonly<{
  member: Member
  resolved: Resolved
  availability: Availability
  operations: readonly OperationView[] | Readonly<{ unsupported: string }>
  changes: ChangesAnswer
}>
export type DrbView = Readonly<{
  drb: Drb
  standing: Standing
  /** Null for a released DRB: its members are listed by its definition and not asked. */
  members: readonly MemberView[] | null
  aggregate: Aggregate | null
  users: PortRead<readonly Consumer[]>
  subscribers: PortRead<readonly string[]>
  recent: readonly RecordEntry[]
  pending: readonly PendingSettle[]
}>

export type NewMember = Readonly<{ ref: ResourceRef; role: Role }>
export type CreateInput = Readonly<{
  title: string
  purpose: string
  scope: string
  members: readonly NewMember[]
  sleep?: SleepPolicy
  request: string
}>
export type DeriveInput = Omit<CreateInput, 'members'> &
  Readonly<{
    from: DrbId
    /** Each member of the source that goes on: kept as it is, or with another resource in its place. */
    keep: readonly Readonly<{ member: MemberId; ref?: ResourceRef; role?: Role }>[]
    /** Holds the source itself as a member; it must be in use. */
    reference: boolean
    add: readonly NewMember[]
  }>
export type Created = Readonly<{ drb: Drb; recalled: boolean; members: readonly MemberView[] }>

const RECENT = 20
const DEFAULT_SLEEP: SleepPolicy = { kind: 'never', reason: 'no sleep policy was given' }
const NOT_FOUND = refusal('not-found', 'no such DRB', 'find lists the DRBs of this tenant')

async function memberView(asking: Asking, member: Member): Promise<MemberView> {
  const [resolved, availability, operations, changes] = await Promise.all([
    asking.resolve(member.ref),
    asking.availability(member.ref),
    asking.operations(member),
    asking.changes(member.ref),
  ])
  return {
    member,
    resolved,
    availability,
    operations:
      operations.state === 'unsupported'
        ? { unsupported: operations.reason }
        : operations.value.map(({ name, summary, parameters, effect, conditions }) => ({
            name,
            summary,
            parameters,
            effect,
            conditions: conditions ?? [],
          })),
    changes,
  }
}

/** Every member that is to be added must be seen by the asker; the first that is not names itself in the refusal. */
async function unseen(asking: Asking, members: readonly NewMember[]): Promise<Outcome<null>> {
  for (const [index, { ref, role }] of members.entries()) {
    const resolved = await asking.resolve(ref)
    const what = `member ${String(index + 1)} "${role.name}" (${ref.kind})`
    if (resolved.state === 'basis-unavailable')
      return unavailable(`${what} cannot be checked now: ${resolved.reason}`)
    if (resolved.state === 'not-found')
      return refused(
        refusal(
          'member-not-found',
          `${what} is not there, or you may not see it`,
          'name a resource you can see',
        ),
      )
  }
  return done(null)
}

async function viewOf(deps: DrbDependencies, asker: Asker, drb: Drb): Promise<Outcome<DrbView>> {
  const live = await liveOf(deps, asker)
  if (live.kind !== 'done') return live
  const [records, pending] = await Promise.all([
    deps.store.records(asker.tenant, drb.id, 0, 10_000),
    deps.store.pendingOf(asker.tenant, drb.id),
  ])
  if (records.kind === 'unavailable') return unread(records)
  if (pending.kind === 'unavailable') return unread(pending)
  const ports = deps.ports()
  const open = drb.life.state === 'open'
  const members = open
    ? await Promise.all(drb.definition.members.map(member => memberView(live.value.asking, member)))
    : null
  const none = <T>(name: string): PortRead<T> => ({ kind: 'unavailable', reason: NO_PORT(name) })
  const [users, subscribers] = await Promise.all([
    ports.consumers?.using(asker.tenant, drb.id) ?? none<readonly Consumer[]>('consumers'),
    ports.subscriptions?.of(asker.tenant, drb.id) ?? none<readonly string[]>('subscriptions'),
  ])
  return done({
    drb,
    standing: standingOf(drb),
    members,
    aggregate:
      members === null
        ? null
        : aggregate(
            members.map(each => ({ member: each.member.id, availability: each.availability })),
          ),
    users,
    subscribers,
    recent: records.value.slice(-RECENT),
    pending: pending.value,
  })
}

async function made(
  deps: DrbDependencies,
  asker: Asker,
  drb: Drb,
  recalled: boolean,
): Promise<Outcome<Created>> {
  const live = await liveOf(deps, asker)
  if (live.kind !== 'done') return live
  const members = await Promise.all(
    drb.definition.members.map(member => memberView(live.value.asking, member)),
  )
  return done({ drb, recalled, members })
}

async function create(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  input: CreateInput,
  derivedFrom: Readonly<{ drb: DrbId; revision: number }> | null = null,
): Promise<Outcome<Created>> {
  const live = await liveOf(deps, asker)
  if (live.kind !== 'done') return live
  const checked = await unseen(live.value.asking, input.members)
  if (checked.kind !== 'done') return checked
  const { title, purpose, scope, members, request } = input
  const sleep = input.sleep ?? DEFAULT_SLEEP
  const intent = canonicalIntent({ title, purpose, scope, members, sleep, derivedFrom })
  const command = { id: deps.mint(), tenant: asker.tenant, title, purpose, scope, members, sleep }
  const answer = await deps.store.create(asker.tenant, {
    ...command,
    derivedFrom,
    by,
    at: deps.clock.now(),
    request,
    intent,
  })
  if (answer.kind !== 'committed') return uncommitted(answer)
  if (answer.value.kind === 'refused') return refused(answer.value.refusal)
  return made(deps, asker, answer.value.drb, answer.value.kind === 'recalled')
}

export function createManage(deps: DrbDependencies) {
  const { store, clock } = deps

  return {
    async show(asker: Asker, id: DrbId): Promise<Outcome<DrbView>> {
      const read = await store.get(asker.tenant, id)
      if (read.kind === 'unavailable') return unread(read)
      const admission = admit('view', standingOf(read.value ?? undefined))
      if (admission.kind === 'refused') return refused(admission.refusal)
      return viewOf(deps, asker, read.value as Drb)
    },

    async list(asker: Asker, query: ListQuery): Promise<Outcome<readonly Drb[]>> {
      const read = await store.list(asker.tenant, query)
      return read.kind === 'unavailable' ? unread(read) : done(read.value)
    },

    create: (asker: Asker, by: Actor, input: CreateInput) => create(deps, asker, by, input),

    async derive(asker: Asker, by: Actor, input: DeriveInput): Promise<Outcome<Created>> {
      const read = await store.get(asker.tenant, input.from)
      if (read.kind === 'unavailable') return unread(read)
      const source = read.value ?? undefined
      const admission = admit('derive', standingOf(source))
      if (admission.kind === 'refused') return refused(admission.refusal)
      const from = source as Drb
      const kept: NewMember[] = []
      for (const { member, ref, role } of input.keep) {
        const found = from.definition.members.find(each => each.id === member)
        if (found === undefined)
          return refused(
            refusal(
              'unknown-member',
              `no member ${member} in the DRB it derives from`,
              'show lists its members',
            ),
          )
        kept.push({ ref: ref ?? found.ref, role: role ?? found.role })
      }
      if (input.reference && from.life.state !== 'open')
        return refused(
          refusal(
            'released',
            'a released DRB cannot be held as a member',
            'keep the members you need instead',
          ),
        )
      const whole: NewMember[] = input.reference
        ? [
            {
              ref: { kind: DRB_KIND, identity: from.id },
              role: { name: from.definition.title, purpose: 'what this was derived from' },
            },
          ]
        : []
      const { title, purpose, scope, request } = input
      const sleep = input.sleep ?? from.definition.sleep
      const members = [...kept, ...whole, ...input.add]
      const derivedFrom = { drb: from.id, revision: from.definition.revision }
      return create(
        deps,
        asker,
        by,
        { title, purpose, scope, members, sleep, request },
        derivedFrom,
      )
    },

    async adjust(
      asker: Asker,
      by: Actor,
      id: DrbId,
      expected: number,
      change: Change,
    ): Promise<Outcome<Readonly<{ drb: Drb; added: readonly MemberId[] }>>> {
      const live = await liveOf(deps, asker)
      if (live.kind !== 'done') return live
      const checked = await unseen(live.value.asking, change.add ?? [])
      if (checked.kind !== 'done') return checked
      const command = { id, expected, change, by, at: clock.now() }
      const answer = await store.adjust(asker.tenant, command)
      if (answer.kind !== 'committed') return uncommitted(answer)
      if (answer.value.kind === 'refused') {
        const { refusal: why, current, through } = answer.value
        const detail = {
          ...(current === undefined ? {} : { current }),
          ...(through === undefined ? {} : { through }),
        }
        return refused({ ...why, detail })
      }
      return done({ drb: answer.value.drb, added: answer.value.added })
    },

    async history(
      asker: Asker,
      id: DrbId,
      after: number,
      limit: number,
    ): Promise<Outcome<readonly RecordEntry[]>> {
      const read = await store.get(asker.tenant, id)
      if (read.kind === 'unavailable') return unread(read)
      if (admit('view', standingOf(read.value ?? undefined)).kind === 'refused')
        return refused(NOT_FOUND)
      const records = await store.records(asker.tenant, id, after, limit)
      return records.kind === 'unavailable' ? unread(records) : done(records.value)
    },
  }
}
