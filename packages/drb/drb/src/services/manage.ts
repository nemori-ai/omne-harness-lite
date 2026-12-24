import type {
  KindView,
  Outcome,
  MemberView,
  DrbView,
  NewMember,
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
  canonicalIntent,
  intentKey,
  refusal,
  standingOf,
  titleOf,
  DRB_KIND,
  type Actor,
  type Asker,
  type Change,
  type Drb,
  type DrbId,
  type Follow,
  type Intent,
  type Member,
  type MemberId,
  type PlacedMember,
  type HandoffFate,
  type RecordEntry,
  type RecordKind,
  type RecordRead,
  type SleepPolicy,
} from '@omne-harness/drb-contract'
import type { Asking } from '../asking.ts'
import { done, refused, unavailable, uncommitted, unread } from '../outcome.ts'
import { liveOf, NO_PORT, type DrbDependencies } from './context.ts'
import { pruneAround } from './reach.ts'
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

/** The members that are to be added, each with what its kind says of it. Every one must be seen by the asker; the first that is not names itself in the refusal. */
async function placed<T extends NewMember>(
  asking: Asking,
  members: readonly T[],
): Promise<Outcome<readonly (T & PlacedMember)[]>> {
  for (const [index, { ref, role }] of members.entries()) {
    const what = `member ${String(index + 1)} "${role.name}" (${ref.kind})`
    const written = (asking.kinds() ?? []).find(each => each.kind === ref.kind)
    if (written === undefined && asking.kinds() !== undefined)
      return refused(
        refusal(
          'unknown-kind',
          `${what}: no kind of resource is called "${ref.kind}" here`,
          `use one of: ${(asking.kinds() ?? []).map(each => each.kind).join(', ')}; DRB help create shows how each is written`,
        ),
      )
    const resolved = await asking.resolve(ref)
    if (resolved.state === 'basis-unavailable')
      return unavailable(`${what} cannot be checked now: ${resolved.reason}`)
    if (resolved.state === 'not-found')
      return refused(
        refusal(
          'member-not-found',
          `${what} is not there, or you may not see it`,
          written === undefined
            ? 'name a resource you can see'
            : `name a resource you can see, written as ${written.reference}`,
        ),
      )
  }
  return done(
    members.map(member =>
      asking.kind(member.ref)?.directory === true ? { ...member, directory: true } : member,
    ),
  )
}

const followsOf = (intents: readonly Intent[], drb: DrbId): readonly Follow[] =>
  intents
    .filter(intent => intent.drb === drb)
    .sort((a, b) => (intentKey(a) < intentKey(b) ? -1 : 1))
    .map(({ recipient, member, level }) => ({ recipient, member, level }))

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
    follows: followsOf(following.value.intents, drb.id),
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

export function createManage(deps: DrbDependencies) {
  const { store, clock } = deps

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
              role: { name: titleOf(from.definition), purpose: 'what this was derived from' },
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
      const add = await placed(live.value.asking, change.add ?? [])
      if (add.kind !== 'done') return add
      const answer = await store.adjust(asker.tenant, {
        id,
        expected,
        change: { ...change, add: add.value },
        by,
        at: clock.now(),
      })
      if (answer.kind !== 'committed') return uncommitted(answer)
      if (answer.value.kind === 'refused') {
        const { refusal: why, current, through } = answer.value
        const detail = {
          ...(current === undefined ? {} : { current }),
          ...(through === undefined ? {} : { through }),
        }
        return refused({ ...why, detail })
      }
      await pruneAround(deps, asker, id)
      await settlingOf(deps).refresh(asker, id)
      return done({ drb: answer.value.drb, added: answer.value.added })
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
