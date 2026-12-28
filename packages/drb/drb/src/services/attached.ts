import {
  canonicalIntent,
  DRB_KIND,
  NOT_ATTACHED,
  refusal,
  seenIs,
  type Actor,
  type Asker,
  type Attached,
  type AttachAdjust,
  type AttachAnother,
  type AttachDone,
  type AttachForNew,
  type AttachInput,
  type AttachMake,
  type AttachOperation,
  type Consumers,
  type DrbId,
  type Entry,
  type ForNew,
  type Freed,
  type MadeForNew,
  type Outcome,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable, uncommitted, unread } from '../outcome.ts'
import type { AttachCommand, AttachRecord, AttachResult } from '../transactions/attach.ts'
import { REQUEST_CONFLICT, type NewDrb } from '../transactions/manage.ts'
import { asItStands, instead, namedIn, planned, unfinishedIn, type Planned } from './attach-plan.ts'
import { plannedAdjust, plannedMake } from './attach-several.ts'
import { changedSince, drbEntry, readNow, shownOf, type Now } from './attached-now.ts'
import { NO_PORT, type DrbDependencies } from './context.ts'
import { madeForNew, plannedAnother, plannedForNew } from './for-new.ts'
import { lettingGo, stillReading, type LetGo, type Whole } from './letting.ts'
import { ported } from './ported.ts'
import { pruneAround } from './reach.ts'
import { settlingOf } from './subscriptions.ts'
import { finish } from './finish.ts'

const ANOTHERS = refused(
  refusal(
    'another-session',
    'an agent changes only what is attached to its own session',
    'hand it over to that session, or ask a person',
  ),
)

type Key = Readonly<{ scope: string; request: string; intent: string }>

async function recalled({ store }: DrbDependencies, asker: Asker, { scope, request, intent }: Key) {
  const kept = await store.request(asker.tenant, scope, request)
  if (kept.kind === 'unavailable') return unread(kept)
  if (kept.value === null) return done(null)
  return kept.value.intent === intent
    ? done(kept.value.result as unknown as AttachRecord)
    : refused(REQUEST_CONFLICT)
}

async function written(
  deps: DrbDependencies,
  asker: Asker,
  command: AttachCommand,
): Promise<Outcome<Exclude<AttachResult, { kind: 'refused' }>>> {
  const answer = await deps.store.attach(asker.tenant, command)
  if (answer.kind !== 'committed') return uncommitted(answer)
  const { value } = answer
  if (value.kind === 'refused') return refused(value.refusal)
  if (value.kind === 'recorded' && command.put.kind === 'adjust') {
    await pruneAround(deps, asker, command.put.id)
    await settlingOf(deps).refresh(asker, command.put.id)
  }
  return done(value)
}

function usingOnce(consumers: Consumers): Consumers {
  const read = new Map<string, ReturnType<Consumers['using']>>()
  return {
    ...consumers,
    using(tenant, drbs) {
      const key = JSON.stringify(drbs)
      const answer = read.get(key) ?? consumers.using(tenant, drbs)
      read.set(key, answer)
      return answer
    },
  }
}

async function told(
  consumers: Consumers,
  asker: Asker,
  consumer: string,
  named: readonly Entry[],
  ended: AttachRecord['done'],
): Promise<Outcome<AttachDone>> {
  const still = await stillReading(consumers, asker, consumer, named)
  // It is done whatever keeps it from being written cannot be told now.
  return done({ ...ended, still: still.kind === 'done' ? still.value : [] })
}

type Plan = (consumers: Consumers, now: Now) => Promise<Outcome<Planned>>
type Lets = Readonly<{ operation: AttachOperation | Whole; seen: readonly string[] }>
const NOTHING_LET: Lets = { operation: { kind: 'whole', to: null }, seen: [] }
/** What a request names, and which of the places attached now those are, for one answered again. */
type Naming = Readonly<{
  refs: readonly ResourceRef[]
  among(entries: readonly Entry[]): readonly Entry[]
}>
const namedBy = (refs: readonly ResourceRef[]): Naming => ({
  refs,
  among: entries => refs.flatMap(what => namedIn(entries, { kind: 'attach', what })),
})

/** Writes a plan, and has the consumer select what it came to with what a person let go of. */
function createCarrying(deps: DrbDependencies) {
  /** A person lets go of what other DRBs keep before the DRB is changed: stopped between the two, the place still shows for reading only, and asking again does the rest. */
  async function letFirst(
    consumers: Consumers,
    asker: Asker,
    by: Actor,
    now: Now,
    plan: Planned,
    key: Key,
    letGo: readonly LetGo[],
  ): Promise<Outcome<null>> {
    const elsewhere = letGo.filter(each => !each.own)
    if (plan.put.kind !== 'adjust' || elsewhere.length === 0) return done(null)
    const { stands } = asItStands(now).done
    const answer = await consumers.select(
      asker,
      by,
      now.consumer,
      stands!,
      `${key.request}/let`,
      now.selected,
      elsewhere.map(freedOf),
    )
    if (answer.kind === 'changed') return changedNow(consumers, asker, now.consumer)
    return ported(answer)
  }

  async function changedNow(consumers: Consumers, asker: Asker, consumer: string) {
    const since = await readNow(deps, consumers, asker, consumer)
    return since.kind === 'done' ? changedSince(deps, consumers, asker, since.value) : since
  }

  async function carried(
    consumers: Consumers,
    asker: Asker,
    by: Actor,
    now: Now,
    plan: Planned,
    key: Key,
    letGo: readonly LetGo[],
  ): Promise<Outcome<AttachDone>> {
    const first = await letFirst(consumers, asker, by, now, plan, key, letGo)
    if (first.kind !== 'done') return first
    const { put, done: outcome } = plan
    const selects = outcome.stands !== null
    const record: AttachRecord = {
      done: {
        ...outcome,
        unfinished: await unfinishedIn(now, plan),
        freed: [...new Set(letGo.map(({ name }) => name))],
      },
      expected: now.selected,
      made: put.kind === 'make' ? put.drb.id : null,
      frees: selects ? letGo.map(freedOf) : [],
      ended: { kind: selects ? 'open' : 'done' },
    }
    const wrote = await written(deps, asker, {
      ...key,
      consumer: now.consumer,
      by,
      at: deps.clock.now(),
      put,
      record,
    })
    if (wrote.kind !== 'done') return wrote
    if (wrote.value.kind === 'stale') return changedNow(consumers, asker, now.consumer)
    const asked = { by, consumer: now.consumer, ...key }
    const ended = await finish(deps, consumers, asker, asked, wrote.value.record)
    return ended.kind === 'done'
      ? told(consumers, asker, now.consumer, plan.named, ended.value)
      : ended
  }

  return carried
}

async function startWith<Not extends Extract<ForNew, { kind: 'nothing-made' }> = never>(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  consumer: string,
  key: Key,
  planFor: () => Promise<Outcome<NewDrb | Not>>,
): Promise<Outcome<MadeForNew | Not>> {
  const kept = await recalled(deps, asker, key)
  if (kept.kind !== 'done') return kept
  if (kept.value !== null) return done({ kind: 'recalled', drb: standsAt(kept.value) })
  const plan = await planFor()
  if (plan.kind !== 'done') return plan
  if ('kind' in plan.value) return done(plan.value)
  const drb = plan.value
  const wrote = await written(deps, asker, {
    ...key,
    consumer,
    by,
    at: deps.clock.now(),
    put: { kind: 'make', drb },
    record: madeForNew(drb.id),
  })
  if (wrote.kind !== 'done') return wrote
  if (wrote.value.kind === 'stale') throw new TypeError('a new DRB has no revision to be stale')
  const kind = wrote.value.kind === 'recalled' ? 'recalled' : 'made'
  return done({ kind, drb: standsAt(wrote.value.record) })
}

export function createAttached(deps: DrbDependencies) {
  const carried = createCarrying(deps)

  async function once(
    asker: Asker,
    by: Actor,
    consumer: string,
    key: Key,
    plan: Plan,
    named: Naming,
    lets: Lets = NOTHING_LET,
  ): Promise<Outcome<AttachDone>> {
    if (by.kind === 'agent' && by.consumer !== consumer) return ANOTHERS
    const { consumers: port } = deps.ports()
    if (port === undefined) return unavailable(NO_PORT('consumers'))
    const consumers = usingOnce(port)
    const kept = await recalled(deps, asker, key)
    if (kept.kind !== 'done') return kept
    if (kept.value !== null) {
      const ended = await finish(deps, consumers, asker, { by, consumer, ...key }, kept.value)
      if (ended.kind !== 'done') return ended
      const since = await readNow(deps, consumers, asker, consumer)
      const entries = since.kind === 'done' ? named.among(since.value.entries) : []
      return told(consumers, asker, consumer, entries, ended.value)
    }
    const read = await readNow(deps, consumers, asker, consumer, named.refs)
    if (read.kind !== 'done') return read
    const now = read.value
    const letGo = await lettingGo(deps, consumers, asker, by, now, lets.operation, lets.seen)
    if (letGo.kind !== 'done') return letGo
    const made = await plan(consumers, now)
    if (made.kind === 'done' && made.value.done.changed)
      return carried(consumers, asker, by, now, made.value, key, letGo.value)
    if (letGo.value.length === 0 || !letsAlone(made))
      return made.kind === 'done' ? carried(consumers, asker, by, now, made.value, key, []) : made
    return carried(consumers, asker, by, now, asItStands(now), key, letGo.value)
  }

  return {
    async read(asker: Asker, consumer: string): Promise<Outcome<Attached>> {
      const { consumers } = deps.ports()
      if (consumers === undefined) return unavailable(NO_PORT('consumers'))
      const now = await readNow(deps, consumers, asker, consumer)
      return now.kind === 'done' ? shownOf(deps, consumers, asker, now.value) : now
    },

    /** One change of what is attached, once per request key: the same key and intent answer what it came to the first time. */
    change(
      asker: Asker,
      by: Actor,
      consumer: string,
      input: AttachInput,
    ): Promise<Outcome<AttachDone>> {
      const { request, operation, seen = null, way = null, frees = [] } = input
      const intent = canonicalIntent({ operation, seen, way })
      const key = { scope: `attached/${consumer}`, request, intent }
      const plan: Plan = async (consumers, now) =>
        seen === null || seenIs(seen, now.selected, now.drb)
          ? planned(deps, consumers, asker, by, now, input)
          : changedSince(deps, consumers, asker, now)
      const among = (entries: readonly Entry[]) => namedIn(entries, operation)
      const named: Naming = { refs: [operation.what], among }
      return once(asker, by, consumer, key, plan, named, { operation, seen: frees })
    },

    adjust(
      asker: Asker,
      by: Actor,
      consumer: string,
      { request, change, revision }: AttachAdjust,
    ): Promise<Outcome<AttachDone>> {
      const intent = canonicalIntent({ change, revision: revision ?? null })
      const key = { scope: `adjust/${consumer}`, request, intent }
      const plan: Plan = async (consumers, now) =>
        revision === undefined || revision === now.drb?.definition.revision
          ? plannedAdjust(deps, consumers, asker, by, now, change)
          : changedSince(deps, consumers, asker, now)
      const named = namedBy((change.add ?? []).map(({ ref }) => ref))
      return once(asker, by, consumer, key, plan, named)
    },

    make(
      asker: Asker,
      by: Actor,
      consumer: string,
      input: AttachMake,
    ): Promise<Outcome<AttachDone>> {
      const { request, ...rest } = input
      const key = { scope: `make/${consumer}`, request, intent: canonicalIntent(rest) }
      const plan: Plan = (consumers, now) => plannedMake(deps, consumers, asker, now, input)
      const named = namedBy(input.add.map(({ ref }) => ref))
      return once(asker, by, consumer, key, plan, named)
    },

    async forNew(
      asker: Asker,
      by: Actor,
      consumer: string,
      { places, request }: AttachForNew,
    ): Promise<Outcome<ForNew>> {
      const key = { scope: `new/${consumer}`, request, intent: canonicalIntent({ places }) }
      return startWith(deps, asker, by, consumer, key, () =>
        plannedForNew(deps, asker, consumer, places),
      )
    },

    async another(
      asker: Asker,
      by: Actor,
      consumer: string,
      input: AttachAnother,
    ): Promise<Outcome<MadeForNew>> {
      const { request, ...rest } = input
      const key = { scope: `new/${consumer}`, request, intent: canonicalIntent(rest) }
      return startWith<never>(deps, asker, by, consumer, key, () =>
        plannedAnother(deps, asker, consumer, input),
      )
    },

    take(
      asker: Asker,
      by: Actor,
      consumer: string,
      drb: DrbId | null,
      request: string,
      frees: readonly string[] = [],
    ): Promise<Outcome<AttachDone>> {
      const key = { scope: `${drb === null ? 'leave' : 'use'}/${consumer}`, request }
      const plan: Plan = async (_, now) => {
        if (drb === null) return done(instead({ kind: 'emptied' }, []))
        const added = await drbEntry(now, { kind: DRB_KIND, identity: drb })
        return added.kind === 'done' ? done(instead({ kind: 'drb', drb }, [added.value])) : added
      }
      const intent = { ...key, intent: drb ?? 'nothing' }
      const refs = drb === null ? [] : [{ kind: DRB_KIND, identity: drb }]
      const named: Naming = { refs, among: entries => entries }
      return once(asker, by, consumer, intent, plan, named, {
        operation: { kind: 'whole', to: drb },
        seen: frees,
      })
    },
  }
}

function standsAt({ done: { stands } }: AttachRecord): DrbId {
  if (stands?.kind !== 'drb') throw new TypeError('what was made for a new session is a DRB')
  return stands.drb
}
const freedOf = ({ mark, allows }: LetGo): Freed => ({ mark, allows })
/** What a person asks for that needs no change of what is attached still lets go of what keeps it. */
const letsAlone = (made: Outcome<Planned>): boolean =>
  made.kind === 'done' || (made.kind === 'refused' && made.refusal.code === NOT_ATTACHED.code)
