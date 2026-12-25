import type {
  KindView,
  Outcome,
  MemberView,
  DrbView,
  CreateInput,
  DeriveInput,
  Created,
  Listed,
  ListQuery,
  PortRead,
  Consumer,
} from '@omne-harness/drb-contract'
import {
  reachedFrom,
  admit,
  aggregate,
  changeById,
  canonicalIntent,
  intentKey,
  refusal,
  standingOf,
  type Actor,
  type Asker,
  type NamedChange,
  type Drb,
  type DrbId,
  type Follow,
  type Intent,
  type Member,
  type MemberId,
  type HandoffFate,
  type RecordEntry,
  type RecordKind,
  type RecordRead,
  type SleepPolicy,
} from '@omne-harness/drb-contract'
import type { Asking } from '../asking.ts'
import { adjustRefused, done, refused, unavailable, uncommitted, unread } from '../outcome.ts'
import { lineOf, liveOf, NO_PORT, type DrbDependencies } from './context.ts'
import { derivedFrom } from './derived.ts'
import { judgeAdjust, touchesPlaces } from './guard.ts'
import { placed, unmarkable } from './placed.ts'
import { inTurn, pruneAround } from './reach.ts'
import { recordsOf } from './records.ts'
import { settlingOf } from './subscriptions.ts'

const RECENT = 20
const HANDOFFS = 5

/** Each entry as it is read: a handoff with where its input is now, asked of the session side this time. */
async function readOf(
  deps: DrbDependencies,
  asker: Asker,
  entries: readonly RecordEntry[],
): Promise<readonly RecordRead[]> {
  const { handoffs } = deps.ports()
  const fateOf = async (to: string, input: string): Promise<HandoffFate> => {
    if (handoffs === undefined) return { kind: 'unavailable', reason: NO_PORT('handoffs') }
    try {
      const fate = await handoffs.fate(asker, to, input)
      return fate.kind === 'read' ? fate.value : fate
    } catch {
      return { kind: 'unavailable', reason: 'the handoffs port did not answer' }
    }
  }
  return Promise.all(
    entries.map(async entry => ({
      ...entry,
      fate: entry.what.kind === 'handoff' ? await fateOf(entry.what.to, entry.what.input) : null,
    })),
  )
}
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

/** Who follows a DRB, a session named as the one at the work now. */
const followsOf = (
  deps: DrbDependencies,
  intents: readonly Intent[],
  { id, tenant }: Drb,
): Promise<readonly Follow[]> =>
  Promise.all(
    intents
      .filter(intent => intent.drb === id)
      .sort((a, b) => (intentKey(a) < intentKey(b) ? -1 : 1))
      .map(async ({ recipient, member, level }) => {
        if (recipient.kind === 'person') return { recipient, member, level }
        const at = await lineOf(deps, tenant, recipient.consumer)
        const consumer = at.kind === 'read' ? at.value.head : recipient.consumer
        return { recipient: { kind: 'session', consumer }, member, level }
      }),
  )

async function viewOf(deps: DrbDependencies, asker: Asker, drb: Drb): Promise<Outcome<DrbView>> {
  const live = await liveOf(deps, asker)
  if (live.kind !== 'done') return live
  const [records, pending, following] = await Promise.all([
    recordsOf(deps.store, asker.tenant, drb.id),
    deps.store.pendingOf(asker.tenant, drb.id),
    deps.store.following(asker.tenant),
  ])
  if (records.kind === 'unavailable') return unread(records)
  if (pending.kind === 'unavailable') return unread(pending)
  if (following.kind === 'unavailable') return unread(following)
  const ports = deps.ports()
  const open = drb.life.state === 'open'
  const members = open
    ? await Promise.all(drb.definition.members.map(member => memberView(live.value.asking, member)))
    : null
  // As in the impact: a port this deployment does not adapt adds nobody; one it adapts and cannot read is not known.
  const nobody = <T>(): PortRead<readonly T[]> => ({ kind: 'read', value: [] })
  const [users, subscribers] = await Promise.all([
    ports.consumers?.using(asker.tenant, reachedFrom(live.value.tenant, drb.id)) ??
      nobody<Consumer>(),
    ports.subscriptions?.of(asker.tenant, drb.id) ?? nobody<string>(),
  ])
  const recent = records.value.slice(-RECENT)
  const handed = records.value.filter(({ what }) => what.kind === 'handoff').slice(-HANDOFFS)
  const shown = [...new Set([...handed, ...recent])].sort((a, b) => a.seq - b.seq)
  const read = await readOf(deps, asker, shown)
  const readIn = (entries: readonly RecordEntry[]) =>
    read.filter(each => entries.some(entry => entry.seq === each.seq))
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
    follows: await followsOf(deps, following.value.intents, drb),
    recorded: records.value.length,
    recent: readIn(recent),
    handoffs: readIn(handed),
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
  const members = await placed(live.value.asking, input.members)
  if (members.kind !== 'done') return members
  const { title, purpose, scope, request } = input
  const sleep = input.sleep ?? DEFAULT_SLEEP
  const intent = canonicalIntent({
    title,
    purpose,
    scope,
    members: input.members,
    sleep,
    derivedFrom,
  })
  const answer = await deps.store.create(asker.tenant, {
    id: deps.mint(),
    tenant: asker.tenant,
    title,
    purpose,
    scope,
    members: members.value,
    sleep,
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

async function adjust(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  id: DrbId,
  expected: number,
  asked: NamedChange,
): Promise<Outcome<Readonly<{ drb: Drb; added: readonly MemberId[] }>>> {
  const live = await liveOf(deps, asker)
  if (live.kind !== 'done') return live
  const members = live.value.tenant.get(id)?.definition.members ?? []
  const change = changeById(members, asked)
  const add = await placed(live.value.asking, change.add ?? [])
  if (add.kind !== 'done') return add
  for (const { id: marked, readonly } of change.readonly ?? []) {
    const member = readonly ? members.find(each => each.id === marked) : undefined
    const unfit = member && (await unmarkable(live.value.asking, member.ref))
    if (unfit) return refused(unfit)
  }
  const wanted = { id, expected, change: { ...change, add: add.value } }
  const { consumers } = deps.ports()
  const asks = by.kind === 'agent' ? by.consumer : null
  const keeps =
    consumers === undefined
      ? done([])
      : await judgeAdjust(deps, consumers, asker, by, live.value, { ...wanted, asks })
  if (keeps.kind !== 'done') return keeps
  const command = { ...wanted, by, at: deps.clock.now(), keeps: keeps.value }
  const answer = await deps.store.adjust(asker.tenant, command)
  if (answer.kind !== 'committed') return uncommitted(answer)
  if (answer.value.kind === 'refused') return adjustRefused(answer.value)
  await pruneAround(deps, asker, id)
  await settlingOf(deps).refresh(asker, id)
  return done({ drb: answer.value.drb, added: answer.value.added })
}

export function createManage(deps: DrbDependencies) {
  const { store } = deps

  return {
    async kinds(asker: Asker): Promise<Outcome<readonly KindView[]>> {
      const live = await liveOf(deps, asker)
      if (live.kind !== 'done') return live
      const kinds = live.value.asking.kinds()
      return kinds === undefined
        ? unavailable('the kinds of resource cannot be read now')
        : done(kinds)
    },
    async show(asker: Asker, id: DrbId): Promise<Outcome<DrbView>> {
      const read = await store.get(asker.tenant, id)
      if (read.kind === 'unavailable') return unread(read)
      const admission = admit('view', standingOf(read.value ?? undefined))
      if (admission.kind === 'refused') return refused(admission.refusal)
      return viewOf(deps, asker, read.value as Drb)
    },

    async list(asker: Asker, query: ListQuery): Promise<Outcome<Listed>> {
      const read = await store.list(asker.tenant, query)
      return read.kind === 'unavailable' ? unread(read) : done(read.value)
    },

    create: (asker: Asker, by: Actor, input: CreateInput) => create(deps, asker, by, input),

    async derive(asker: Asker, by: Actor, input: DeriveInput): Promise<Outcome<Created>> {
      const derived = await derivedFrom(deps, asker, by, input)
      if (derived.kind !== 'done') return derived
      const { from, members } = derived.value
      const { title, purpose, scope, request, add } = input
      const sleep = input.sleep ?? from.definition.sleep
      const made = { title, purpose, scope, members: [...members, ...add], sleep, request }
      return create(deps, asker, by, made, { drb: from.id, revision: from.definition.revision })
    },

    adjust: (asker: Asker, by: Actor, id: DrbId, expected: number, change: NamedChange) => {
      const run = () => adjust(deps, asker, by, id, expected, change)
      return touchesPlaces(change) ? inTurn(deps, asker, run) : run()
    },

    async history(
      asker: Asker,
      id: DrbId,
      after: number,
      limit: number,
      kinds?: readonly RecordKind[],
    ): Promise<Outcome<readonly RecordRead[]>> {
      const read = await store.get(asker.tenant, id)
      if (read.kind === 'unavailable') return unread(read)
      if (admit('view', standingOf(read.value ?? undefined)).kind === 'refused')
        return refused(NOT_FOUND)
      const asked = (read: readonly RecordEntry[]) =>
        kinds === undefined ? read : read.filter(({ what }) => kinds.includes(what.kind))
      const records =
        kinds === undefined
          ? await store.records(asker.tenant, id, after, limit)
          : await recordsOf(store, asker.tenant, id, after, read => asked(read).length >= limit)
      if (records.kind === 'unavailable') return unread(records)
      return done(await readOf(deps, asker, asked(records.value).slice(0, limit)))
    },
  }
}
