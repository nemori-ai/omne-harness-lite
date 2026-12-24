import {
  canonicalIntent,
  DRB_KIND,
  keepsOf,
  refusal,
  seenIs,
  type Actor,
  type Asker,
  type Attached,
  type AttachDone,
  type AttachInput,
  type Consumers,
  type DrbId,
  type Outcome,
  type Refusal,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable, uncommitted, unread, UNKNOWN } from '../outcome.ts'
import type { AttachCommand, AttachRecord, AttachResult } from '../transactions/attach.ts'
import { REQUEST_CONFLICT } from '../transactions/manage.ts'
import { instead, planned, touched, unfinishedIn, type Planned } from './attach-plan.ts'
import { attachedOf, changedSince, drbEntry, placesOf, readNow, type Now } from './attached-now.ts'
import { NO_PORT, type DrbDependencies } from './context.ts'
import { admitChange } from './guard.ts'
import { pruneAround } from './reach.ts'
import { settlingOf } from './subscriptions.ts'

const ANOTHERS = refused(
  refusal(
    'another-session',
    'an agent changes only what is attached to its own session',
    'hand it over to that session, or ask a person',
  ),
)

type Key = Readonly<{ scope: string; request: string; intent: string }>

async function ended(
  { store }: DrbDependencies,
  asker: Asker,
  { scope, request }: Key,
  how: Exclude<AttachRecord['ended'], { kind: 'open' }>,
  answer: Outcome<AttachDone>,
): Promise<Outcome<AttachDone>> {
  const kept = await store.attachEnd(asker.tenant, { scope, request, ended: how })
  return kept.kind === 'committed' ? answer : UNKNOWN
}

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

export function createAttached(deps: DrbDependencies) {
  /** Asks the consumer to select what the change came to, under the request key of the change, and keeps how that ended. One that ended is asked again: the consumer recalls the key, or may have lost what it had not yet put on disk. */
  async function select(
    consumers: Consumers,
    asker: Asker,
    by: Actor,
    consumer: string,
    key: Key,
    record: AttachRecord,
  ): Promise<Outcome<AttachDone>> {
    if (record.ended.kind === 'refused') return refused(record.ended.refusal)
    const { stands } = record.done
    if (stands === null) return done(record.done)
    const { expected } = record
    const before = record.ended.kind === 'done'
    const answer = await consumers.select(asker, by, consumer, stands, key.request, expected)
    const refuse = (why: Refusal) =>
      ended(deps, asker, key, { kind: 'refused', refusal: why }, refused(why))
    switch (answer.kind) {
      case 'done':
        return before
          ? done(record.done)
          : ended(deps, asker, key, { kind: 'done' }, done(record.done))
      case 'changed': {
        const now = await readNow(deps, consumers, asker, consumer)
        const since = now.kind === 'done' ? changedSince(now.value) : now
        return since.kind === 'refused' ? refuse(since.refusal) : since
      }
      case 'refused':
        return before
          ? done(record.done)
          : refuse(refusal('refused-by-consumer', answer.reason, 'show says how it stands'))
      case 'unavailable':
        return record.made === null ? unavailable(answer.reason) : UNKNOWN
      case 'unknown':
        return UNKNOWN
    }
  }

  /** Writes a plan, judged against what may be written now, and has the consumer select what it came to. */
  async function carried(
    consumers: Consumers,
    asker: Asker,
    by: Actor,
    now: Now,
    plan: Planned,
    key: Key,
  ): Promise<Outcome<AttachDone>> {
    const sessions = await touched(consumers, asker, by, now, plan)
    if (sessions.kind !== 'done') return sessions
    const [was, after] = [placesOf(now.entries), placesOf(plan.after)]
    if (plan.done.changed) {
      const unlimited = now.selected.kind === 'none' && !now.selected.emptied
      const change = { before: unlimited ? null : was, after, named: placesOf(plan.named) }
      const { asking } = now.live
      const may = await admitChange(deps, consumers, asker, by, asking, sessions.value, change)
      if (may.kind !== 'done') return may
    }
    const { put, done: outcome } = plan
    const record: AttachRecord = {
      done: { ...outcome, unfinished: await unfinishedIn(now, plan) },
      expected: now.selected,
      made: put.kind === 'make' ? put.drb.id : null,
      ended: { kind: outcome.stands === null ? 'done' : 'open' },
    }
    const keeps = [keepsOf(sessions.value, by, was, after)]
    const wrote = await written(deps, asker, {
      ...key,
      by,
      at: deps.clock.now(),
      put,
      record,
      keeps,
    })
    if (wrote.kind !== 'done') return wrote
    if (wrote.value.kind !== 'stale')
      return select(consumers, asker, by, now.consumer, key, wrote.value.record)
    const since = await readNow(deps, consumers, asker, now.consumer)
    return since.kind === 'done' ? changedSince(since.value) : since
  }

  /** What a key came to before, or else what `plan` makes of what is attached now. */
  async function once(
    asker: Asker,
    by: Actor,
    consumer: string,
    key: Key,
    plan: (consumers: Consumers, now: Now) => Promise<Outcome<Planned>>,
  ): Promise<Outcome<AttachDone>> {
    if (by.kind === 'agent' && by.consumer !== consumer) return ANOTHERS
    const { consumers } = deps.ports()
    if (consumers === undefined) return unavailable(NO_PORT('consumers'))
    const kept = await recalled(deps, asker, key)
    if (kept.kind !== 'done') return kept
    if (kept.value !== null) return select(consumers, asker, by, consumer, key, kept.value)
    const now = await readNow(deps, consumers, asker, consumer)
    if (now.kind !== 'done') return now
    const made = await plan(consumers, now.value)
    if (made.kind !== 'done') return made
    return carried(consumers, asker, by, now.value, made.value, key)
  }

  return {
    async read(asker: Asker, consumer: string): Promise<Outcome<Attached>> {
      const { consumers } = deps.ports()
      if (consumers === undefined) return unavailable(NO_PORT('consumers'))
      const now = await readNow(deps, consumers, asker, consumer)
      return now.kind === 'done' ? done(attachedOf(now.value)) : now
    },

    /** One change of what is attached, once per request key: the same key and intent answer what it came to the first time. */
    change(
      asker: Asker,
      by: Actor,
      consumer: string,
      input: AttachInput,
    ): Promise<Outcome<AttachDone>> {
      const { request, operation, seen, way = null } = input
      const intent = canonicalIntent({ operation, seen, way })
      const key = { scope: `attached/${consumer}`, request, intent }
      return once(asker, by, consumer, key, async (consumers, now) =>
        seenIs(seen, now.selected, now.drb)
          ? planned(deps, consumers, asker, now, input)
          : changedSince(now),
      )
    },

    take(
      asker: Asker,
      by: Actor,
      consumer: string,
      drb: DrbId | null,
      request: string,
    ): Promise<Outcome<AttachDone>> {
      const key = { scope: `${drb === null ? 'leave' : 'use'}/${consumer}`, request }
      return once(asker, by, consumer, { ...key, intent: drb ?? 'nothing' }, async (_, now) => {
        if (drb === null) return done(instead({ kind: 'emptied' }, []))
        const added = await drbEntry(now, { kind: DRB_KIND, identity: drb })
        return added.kind === 'done' ? done(instead({ kind: 'drb', drb }, [added.value])) : added
      })
    },
  }
}
