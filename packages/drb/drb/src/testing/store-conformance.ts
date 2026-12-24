import assert from 'node:assert/strict'
import {
  intentKey,
  markReadonly,
  refusal,
  wantedKey,
  DRB_KIND,
  type Actor,
  type DrbId,
  type Feed,
  type Instant,
  type Intent,
  type Kept,
  type MemberId,
  type Naming,
  type PendingSettle,
  type ResourceRef,
  type SettleEvent,
  type TenantId,
  type Written,
} from '@omne-harness/drb-contract'
import type { DrbStore, StoreAnswer, StoreRead } from '../store.ts'
import type { AttachRecord } from '../transactions/attach.ts'
import type { CloseCommand } from '../transactions/close.ts'
import type { CreateCommand } from '../transactions/manage.ts'
import type { SubscriptionCommand } from '../transactions/subscribe.ts'
import type { AdoptedSelection } from '../txn.ts'

export type StoreCase = Readonly<{
  name: string
  run(create: () => Promise<DrbStore>): Promise<void>
}>

const T1 = 'tenant-1' as TenantId
const T2 = 'tenant-2' as TenantId
const BY: Actor = { kind: 'agent', principal: 'p1', consumer: 'session-1' }
const PERSON: Actor = { kind: 'person', principal: 'p1' }
const at = (minute: number) => `2026-11-30T09:${String(minute).padStart(2, '0')}:00.000Z` as Instant
const id = (name: string) => `drb_${name.padStart(8, '0')}` as DrbId
const m = (n: number) => `m${String(n)}` as MemberId
const dir = (path: string): ResourceRef => ({ kind: 'workspace', identity: path })
const inner = (name: string): ResourceRef => ({ kind: DRB_KIND, identity: id(name) })
const ROLE = { name: 'part', purpose: '' }

function committed<T>(answer: StoreAnswer<T>): T {
  assert.equal(answer.kind, 'committed')
  return (answer as Extract<StoreAnswer<T>, { kind: 'committed' }>).value
}
function value<T>(read: StoreRead<T>): T {
  assert.equal(read.kind, 'read')
  return (read as Extract<StoreRead<T>, { kind: 'read' }>).value
}

const creation = (
  name: string,
  refs: readonly ResourceRef[] = [],
  more: Partial<Omit<CreateCommand, keyof Naming>> & Readonly<{ title?: string }> = {},
): CreateCommand => ({
  id: id(name),
  tenant: T1,
  title: `Title ${name}`,
  purpose: `for ${name}`,
  scope: '',
  members: refs.map(ref => ({ ref, role: ROLE })),
  sleep: { kind: 'never', reason: 'test' },
  derivedFrom: null,
  by: BY,
  at: at(1),
  request: `req-${name}`,
  intent: `intent-${name}`,
  ...more,
})
const closing = (name: string, more: Partial<CloseCommand> = {}): CloseCommand => ({
  action: 'release',
  id: id(name),
  confirmed: 'basis',
  current: 'basis',
  seenSeq: 1,
  unsettled: [],
  by: PERSON,
  at: at(9),
  ...more,
})
const operation = (name: string, request: string | null, intent = 'i1', minute = 2) => ({
  drb: id(name),
  member: [m(1)],
  operation: 'write',
  request,
  intent,
  by: BY,
  at: at(minute),
})

const adoption = (name: string, revision: number, source: string): AdoptedSelection => ({
  drb: id(name),
  revision,
  roots: [{ directory: `/${source}`, name: source, writable: true, scope: null, from: [m(1)] }],
  layer: [{ key: `workspace:${source}`, source: { kind: 'workspace', at: source }, from: [m(1)] }],
  lacking: [{ from: [m(2), m(1)], name: 'docs', reason: 'its disk is away' }],
})

export const storeConformance: readonly StoreCase[] = [
  {
    name: 'a request key makes one DRB: the same intent recalls it, another intent is a conflict',
    async run(create) {
      const store = await create()
      const first = committed(await store.create(T1, creation('a', [dir('/w1'), dir('/w2')])))
      assert.equal(first.kind, 'created')
      if (first.kind !== 'created') return
      assert.deepEqual(
        [first.drb.definition.revision, first.drb.minted, first.drb.life, first.drb.createdBy],
        [1, 2, { state: 'open', sleep: 'awake' }, BY],
      )
      assert.deepEqual(
        first.drb.definition.members.map(member => [member.id, member.ref.identity]),
        [
          ['m1', '/w1'],
          ['m2', '/w2'],
        ],
      )
      const again = committed(
        await store.create(T1, {
          ...creation('b', [dir('/w1'), dir('/w2')]),
          request: 'req-a',
          intent: 'intent-a',
        }),
      )
      assert.deepEqual(
        [again.kind, again.kind === 'recalled' && again.drb.id],
        ['recalled', id('a')],
      )
      const other = committed(
        await store.create(T1, { ...creation('c'), request: 'req-a', intent: 'something else' }),
      )
      assert.equal(other.kind === 'refused' && other.refusal.code, 'request-conflict')
      assert.deepEqual(
        value(await store.live(T1)).map(drb => drb.id),
        [id('a')],
      )
      assert.deepEqual(
        value(await store.records(T1, id('a'), 0, 10)).map(entry => [entry.seq, entry.what]),
        [[1, { kind: 'created', revision: 1 }]],
      )
    },
  },
  {
    name: 'a DRB holds at most 64 members, and one derived from none is not found',
    async run(create) {
      const store = await create()
      const many = Array.from({ length: 65 }, (_, n) => dir(`/w${String(n)}`))
      const full = committed(await store.create(T1, creation('a', many)))
      assert.equal(full.kind === 'refused' && full.refusal.code, 'too-many-members')
      const orphan = committed(
        await store.create(T1, creation('b', [], { derivedFrom: { drb: id('zz'), revision: 1 } })),
      )
      assert.equal(orphan.kind === 'refused' && orphan.refusal.code, 'not-found')
      committed(await store.create(T1, creation('c')))
      const derived = committed(
        await store.create(T1, creation('d', [], { derivedFrom: { drb: id('c'), revision: 1 } })),
      )
      assert.deepEqual(derived.kind === 'created' && derived.drb.derivedFrom, {
        drb: id('c'),
        revision: 1,
      })
      assert.deepEqual(
        value(await store.records(T1, id('d'), 0, 10)).map(entry => entry.what.kind),
        ['derived'],
      )
      assert.deepEqual(
        value(await store.live(T1))
          .map(drb => drb.id)
          .sort(),
        [id('c'), id('d')],
      )
    },
  },
  {
    name: 'an adjustment moves the revision by one, refuses a stale one, and judges the member graph of the tenant in its own commit',
    async run(create) {
      const store = await create()
      committed(await store.create(T1, creation('a', [dir('/w1')])))
      committed(await store.create(T1, creation('b')))
      const adjust = (name: string, expected: number, ref: ResourceRef, minute: number) =>
        store.adjust(T1, {
          id: id(name),
          expected,
          change: { add: [{ ref, role: ROLE }] },
          by: PERSON,
          at: at(minute),
        })
      const added = committed(await adjust('a', 1, inner('b'), 2))
      assert.deepEqual(
        added.kind === 'adjusted' && [
          added.drb.definition.revision,
          added.added,
          added.drb.updatedAt,
        ],
        [2, [m(2)], at(2)],
      )
      const stale = committed(await adjust('a', 1, dir('/w9'), 3))
      assert.deepEqual(stale.kind === 'refused' && [stale.refusal.code, stale.current], [
        'stale-revision',
        2,
      ])
      const cycle = committed(await adjust('b', 1, inner('a'), 4))
      assert.deepEqual(cycle.kind === 'refused' && [cycle.refusal.code, cycle.through], [
        'cycle',
        [id('b'), id('a'), id('b')],
      ])
      assert.deepEqual(value(await store.get(T1, id('b')))?.definition.revision, 1)
      assert.deepEqual(
        value(await store.records(T1, id('a'), 0, 10)).map(entry => [
          entry.seq,
          entry.what,
          entry.by,
        ]),
        [
          [1, { kind: 'created', revision: 1 }, BY],
          [2, { kind: 'adjusted', revision: 2 }, PERSON],
        ],
      )
    },
  },
  {
    name: 'two tenants do not meet: neither reads, lists nor writes the DRB of the other, and each has its own request keys',
    async run(create) {
      const store = await create()
      committed(await store.create(T1, creation('a')))
      assert.equal(value(await store.get(T2, id('a'))), null)
      assert.deepEqual(value(await store.live(T2)), [])
      assert.deepEqual(value(await store.list(T2, { state: 'open', text: '', limit: 10 })), {
        drbs: [],
        unnamed: 0,
      })
      assert.deepEqual(value(await store.records(T2, id('a'), 0, 10)), [])
      const foreign = committed(
        await store.adjust(T2, {
          id: id('a'),
          expected: 1,
          change: { title: 'x' },
          by: PERSON,
          at: at(2),
        }),
      )
      assert.equal(foreign.kind === 'refused' && foreign.refusal.code, 'not-found')
      const own = committed(
        await store.create(T2, {
          ...creation('b'),
          tenant: T2,
          request: 'req-a',
          intent: 'another',
        }),
      )
      assert.equal(own.kind, 'created')
      assert.equal(value(await store.get(T1, id('a')))?.definition.title, 'Title a')
    },
  },
  {
    name: 'an operation is recorded before its call; its request key recalls it with what became of the call, and refuses another intent',
    async run(create) {
      const store = await create()
      committed(await store.create(T1, creation('a', [dir('/w1')])))
      const first = committed(await store.operation(T1, operation('a', 'k1')))
      assert.deepEqual(first, { kind: 'recorded', seq: 2 })
      assert.deepEqual(committed(await store.operation(T1, operation('a', 'k1'))), {
        kind: 'recalled',
        seq: 2,
        call: null,
      })
      committed(
        await store.note(T1, {
          drb: id('a'),
          by: BY,
          at: at(3),
          what: { kind: 'call', of: 2, call: 'call-9' },
        }),
      )
      assert.deepEqual(committed(await store.operation(T1, operation('a', 'k1'))), {
        kind: 'recalled',
        seq: 2,
        call: 'call-9',
      })
      const other = committed(await store.operation(T1, operation('a', 'k1', 'i2')))
      assert.equal(other.kind === 'refused' && other.refusal.code, 'request-conflict')
      const keyless = committed(await store.operation(T1, operation('a', null)))
      const second = committed(await store.operation(T1, operation('a', null)))
      assert.deepEqual(
        [keyless, second],
        [
          { kind: 'recorded', seq: 4 },
          { kind: 'recorded', seq: 5 },
        ],
      )
      committed(
        await store.note(T1, {
          drb: id('a'),
          by: BY,
          at: at(4),
          what: { kind: 'no-call', of: 4, reason: 'denied' },
        }),
      )
      assert.deepEqual(value(await store.operations(T1, id('a'))), [
        { seq: 2, call: 'call-9' },
        { seq: 4, call: 'none' },
        { seq: 5, call: null },
      ])
      const missing = committed(await store.operation(T1, operation('zz', null)))
      assert.equal(missing.kind === 'refused' && missing.refusal.code, 'not-found')
    },
  },
  {
    name: 'a noted call owes Notification the operation it ends while the DRB is awake, with who did it and the call; asleep or released it owes none',
    async run(create) {
      const store = await create()
      committed(await store.create(T1, creation('a', [dir('/w1')])))
      type Called = { kind: 'call'; call: string } | { kind: 'no-call'; reason: string }
      const did = async (intent: string, minute: number) => {
        const done = committed(await store.operation(T1, operation('a', null, intent, minute)))
        return done.kind === 'recorded' ? done.seq : -1
      }
      const note = (of: number, what: Called) =>
        store.note(T1, { drb: id('a'), by: BY, at: at(9), what: { ...what, of } })
      const sleep = (to: 'sleeping' | 'awake') =>
        store.sleep(T1, { id: id('a'), to, by: PERSON, at: at(9) })
      const called = await did('i1', 2)
      committed(await note(called, { kind: 'call', call: 'call-9' }))
      const none = await did('i2', 3)
      committed(await note(none, { kind: 'no-call', reason: 'denied' }))
      const asleep = await did('i3', 4)
      committed(await sleep('sleeping'))
      committed(await note(asleep, { kind: 'call', call: 'call-10' }))
      committed(await sleep('awake'))
      const late = await did('i4', 5)
      committed(await store.close(T1, closing('a', { seenSeq: late })))
      committed(await note(late, { kind: 'call', call: 'call-11' }))
      const owed = (seq: number, call: string | null, minute: number) => ({
        id: `operation:${id('a')}:${String(seq)}`,
        kind: 'operation',
        drb: id('a'),
        seq,
        by: BY,
        member: [m(1)],
        operation: 'write',
        call,
        at: at(minute),
        outers: [],
      })
      const outbox = value(await store.outbox(T1))
      assert.deepEqual(
        outbox.filter(item => item.kind === 'operation'),
        [owed(called, 'call-9', 2), owed(none, null, 3)],
      )
    },
  },
  {
    name: 'a release holds only on the basis confirmed, and not when an operation was started since the impact was read',
    async run(create) {
      const store = await create()
      committed(await store.create(T1, creation('a', [dir('/w1')])))
      const stale = committed(
        await store.close(T1, closing('a', { confirmed: 'old', current: 'new' })),
      )
      assert.deepEqual(stale.kind === 'refused' && [stale.refusal.code, stale.basis], [
        'impact-changed',
        'new',
      ])
      committed(await store.operation(T1, operation('a', null)))
      const raced = committed(await store.close(T1, closing('a')))
      assert.deepEqual(raced.kind === 'refused' && [raced.refusal.code, raced.basis], [
        'impact-changed',
        undefined,
      ])
      assert.deepEqual(value(await store.get(T1, id('a')))?.life, { state: 'open', sleep: 'awake' })
      assert.deepEqual(value(await store.outbox(T1)), [])
    },
  },
  {
    name: 'a release writes the life, the record, a snapshot of each call not ended and what is owed, in one commit; then nothing works through it',
    async run(create) {
      const store = await create()
      committed(await store.create(T1, creation('a', [dir('/w1')])))
      committed(await store.create(T1, creation('outer', [inner('a')])))
      committed(await store.create(T1, creation('gone', [inner('a')])))
      committed(await store.close(T1, closing('gone', { at: at(5) })))
      const released = committed(
        await store.close(T1, closing('a', { unsettled: ['call-2', 'call-1', 'call-2'] })),
      )
      assert.deepEqual(
        released.kind === 'closed' && [released.drb.life, released.wasOpen, released.holders],
        [{ state: 'released', at: at(9), by: PERSON }, true, [id('outer')]],
      )
      assert.deepEqual(
        value(await store.records(T1, id('a'), 1, 10)).map(entry => entry.what),
        [
          { kind: 'unsettled-at-release', call: 'call-1' },
          { kind: 'unsettled-at-release', call: 'call-2' },
          { kind: 'released', revision: 1 },
        ],
      )
      assert.deepEqual(
        value(await store.outbox(T1)).filter(item =>
          item.kind === 'member-life'
            ? item.member === id('a')
            : 'drb' in item && item.drb === id('a') && item.kind !== 'operation',
        ),
        [
          { id: `unsub:${id('a')}`, kind: 'unsubscribe-members', drb: id('a'), at: at(9) },
          {
            id: `closed:${id('a')}`,
            kind: 'source-closed',
            drb: id('a'),
            how: 'released',
            at: at(9),
          },
          {
            id: `life:${id('outer')}:${id('a')}:released`,
            kind: 'member-life',
            holder: id('outer'),
            member: id('a'),
            how: 'released',
            at: at(9),
            outers: [],
          },
        ],
      )
      assert.deepEqual(committed(await store.close(T1, closing('a'))), { kind: 'already' })
      const after = committed(await store.operation(T1, operation('a', null)))
      assert.equal(after.kind === 'refused' && after.refusal.code, 'released')
      const adjusted = committed(
        await store.adjust(T1, { id: id('a'), expected: 1, change: {}, by: PERSON, at: at(10) }),
      )
      assert.equal(adjusted.kind === 'refused' && adjusted.refusal.code, 'released')
      const used = committed(
        await store.note(T1, {
          drb: id('a'),
          by: BY,
          at: at(10),
          what: { kind: 'used', consumer: 's1' },
        }),
      )
      assert.equal(used.kind === 'refused' && used.refusal.code, 'released')
      const left = committed(
        await store.note(T1, {
          drb: id('a'),
          by: BY,
          at: at(10),
          what: { kind: 'left', consumer: 's1' },
        }),
      )
      assert.equal(left.kind, 'noted')
      assert.deepEqual(
        value(await store.list(T1, { state: 'released', text: '', limit: 10 }))
          .drbs.map(drb => drb.id)
          .sort(),
        [id('a'), id('gone')],
      )
      committed(await store.dropOutbox(T1, `closed:${id('a')}`))
      assert.equal(
        value(await store.outbox(T1)).some(item => item.id === `closed:${id('a')}`),
        false,
      )
    },
  },
  {
    name: 'a delete takes what a release takes, then the description, the members and the record of the DRB; its identity stays taken',
    async run(create) {
      const store = await create()
      committed(await store.create(T1, creation('a', [dir('/w1'), inner('b')])))
      committed(await store.create(T1, creation('b')))
      committed(await store.create(T1, creation('r')))
      committed(await store.close(T1, closing('r')))
      const deleted = committed(await store.close(T1, closing('a', { action: 'delete' })))
      assert.deepEqual(
        deleted.kind === 'closed' && [
          deleted.drb.life.state,
          deleted.wasOpen,
          deleted.drb.definition.members,
          deleted.drb.definition.title,
        ],
        ['deleted', true, [], ''],
      )
      assert.deepEqual(value(await store.records(T1, id('a'), 0, 10)), [])
      assert.equal(value(await store.get(T1, id('a')))?.life.state, 'deleted')
      assert.deepEqual(
        value(await store.live(T1))
          .map(drb => drb.id)
          .sort(),
        [id('b'), id('r')],
      )
      assert.deepEqual(
        value(await store.outbox(T1))
          .filter(item => item.id.includes(id('a')))
          .map(item => item.id),
        [`unsub:${id('a')}`, `closed:${id('a')}`],
      )
      assert.deepEqual(committed(await store.close(T1, closing('a', { action: 'delete' }))), {
        kind: 'already',
      })
      const again = committed(await store.create(T1, creation('a')))
      assert.equal(again.kind, 'recalled')
      const cycleFree = committed(
        await store.adjust(T1, {
          id: id('b'),
          expected: 1,
          change: { add: [{ ref: inner('a'), role: ROLE }] },
          by: PERSON,
          at: at(11),
        }),
      )
      assert.equal(cycleFree.kind, 'adjusted')
      const before = value(await store.outbox(T1)).length
      const quiet = committed(
        await store.close(T1, closing('r', { action: 'delete', confirmed: '', current: '' })),
      )
      assert.deepEqual(quiet.kind === 'closed' && [quiet.wasOpen, quiet.drb.life.state], [
        false,
        'deleted',
      ])
      assert.equal(value(await store.outbox(T1)).length, before)
    },
  },
  {
    name: 'sleeping and waking change the life once each and are the same when asked again',
    async run(create) {
      const store = await create()
      committed(await store.create(T1, creation('a')))
      const sleep = (to: 'sleeping' | 'awake', minute: number) =>
        store.sleep(T1, { id: id('a'), to, by: PERSON, at: at(minute) })
      const slept = committed(await sleep('sleeping', 2))
      assert.deepEqual(slept.kind === 'changed' && slept.drb.life, {
        state: 'open',
        sleep: 'sleeping',
      })
      assert.equal(committed(await sleep('sleeping', 3)).kind, 'already')
      assert.equal(committed(await sleep('awake', 4)).kind, 'changed')
      assert.equal(committed(await sleep('awake', 5)).kind, 'already')
      assert.deepEqual(
        value(await store.records(T1, id('a'), 1, 10)).map(entry => entry.what.kind),
        ['slept', 'woke'],
      )
      committed(await store.close(T1, closing('a', { seenSeq: 3 })))
      const late = committed(await sleep('sleeping', 6))
      assert.equal(late.kind === 'refused' && late.refusal.code, 'released')
    },
  },
  {
    name: 'the last touch of a DRB is the latest time of an entry of its record that is no sleep or wake, and nothing before it is made or after it is deleted',
    async run(create) {
      const store = await create()
      const before = value(await store.touched(T1, id('a')))
      committed(await store.create(T1, creation('a')))
      committed(await store.create(T1, creation('b')))
      const note = (consumer: string, minute: number) =>
        store.note(T1, {
          drb: id('a'),
          by: BY,
          at: at(minute),
          what: { kind: 'used', consumer },
        })
      committed(await note('s1', 7))
      committed(await note('s2', 4))
      committed(await store.sleep(T1, { id: id('a'), to: 'sleeping', by: PERSON, at: at(8) }))
      committed(await store.sleep(T1, { id: id('a'), to: 'awake', by: PERSON, at: at(9) }))
      const touched = await Promise.all([
        store.touched(T1, id('a')),
        store.touched(T1, id('b')),
        store.touched(T2, id('a')),
      ])
      committed(await store.close(T1, closing('a', { action: 'delete' })))
      assert.deepEqual(
        [before, ...touched.map(value), value(await store.touched(T1, id('a')))],
        [null, at(7), at(1), null, null],
      )
    },
  },
  {
    name: 'every settle a tenant has not finished is read at once, in the order first kept; a put again keeps its place and a drop takes it out',
    async run(create) {
      const store = await create()
      const empty = value(await store.allPending(T1))
      const kept = (drb: string, member: number, event: SettleEvent, minute: number) =>
        ({
          drb: id(drb),
          member: m(member),
          event,
          since: at(minute),
          reason: 'busy',
        }) as PendingSettle
      const put = async (pending: PendingSettle, tenant = T1) =>
        committed(await store.pending(tenant, { kind: 'put', pending }))
      const carried = {
        ...kept('a', 1, 'release', 4),
        ref: { kind: 'test.directory', identity: '/mail', scope: 'inbox' },
        role: 'mail',
      } as PendingSettle
      await put(kept('b', 2, 'release', 3))
      await put(carried)
      await put(kept('a', 1, 'sleep', 5))
      await put(kept('c', 1, 'delete', 6), T2)
      await put({ ...kept('b', 2, 'release', 3), reason: 'still busy' })
      const whole = value(await store.allPending(T1))
      committed(
        await store.pending(T1, { kind: 'drop', drb: id('a'), member: m(1), event: 'sleep' }),
      )
      assert.deepEqual(
        [empty, whole, value(await store.allPending(T1)), value(await store.allPending(T2))],
        [
          [],
          [
            { ...kept('b', 2, 'release', 3), reason: 'still busy' },
            carried,
            kept('a', 1, 'sleep', 5),
          ],
          [{ ...kept('b', 2, 'release', 3), reason: 'still busy' }, carried],
          [kept('c', 1, 'delete', 6)],
        ],
      )
    },
  },
  {
    name: 'a DRB only for one consumer is left out of the list and counted, found by the roles it is shown as, given to who asks for those too, and read by the consumer it is for',
    async run(create) {
      const store = await create()
      const only = (name: string, consumer: string, minute: number, more: object = {}) =>
        ({
          ...creation(name, [dir('/w1')], { at: at(minute), ...more }),
          title: '',
          onlyFor: consumer,
        }) as CreateCommand
      committed(await store.create(T1, creation('a', [], { title: 'Member one', at: at(1) })))
      committed(await store.create(T1, only('b', 'session-1', 2)))
      committed(await store.create(T1, only('c', 'session-2', 3, { purpose: 'compare' })))
      const list = async (more: Partial<Parameters<typeof store.list>[1]> = {}) => {
        const query = { state: 'open', text: '', limit: 10, ...more } as const
        const { drbs, unnamed } = value(await store.list(T1, query))
        return [drbs.map(drb => drb.id), unnamed]
      }
      const role = value(await store.get(T1, id('b')))?.definition.members[0]?.role.name ?? ''
      assert.deepEqual(await list(), [[id('a')], 2])
      assert.deepEqual(await list({ limit: 0 }), [[], 2])
      assert.deepEqual(await list({ text: 'COMPARE' }), [[], 1])
      assert.deepEqual(await list({ text: role }), [[], 2])
      assert.deepEqual(await list({ unnamed: true }), [[id('c'), id('b'), id('a')], 0])
      assert.deepEqual(await list({ unnamed: true, limit: 2 }), [[id('c'), id('b')], 0])
      const mine = async (consumer: string, tenant = T1) =>
        value(await store.onlyFor(tenant, consumer)).map(drb => drb.id)
      assert.deepEqual(await mine('session-1'), [id('b')])
      assert.deepEqual(await mine('session-3'), [])
      assert.deepEqual(await mine('session-1', T2), [])
      const named = { id: id('b'), expected: 1, change: { title: 'Both' }, by: PERSON, at: at(4) }
      committed(await store.adjust(T1, named))
      assert.deepEqual(await mine('session-1'), [])
      assert.deepEqual(await list(), [[id('b'), id('a')], 1])
      committed(await store.close(T1, closing('c')))
      assert.deepEqual(await mine('session-2'), [])
      assert.deepEqual(await list(), [[id('b'), id('a')], 0])
      for (const unnamed of [{}, { unnamed: true }] as const)
        assert.deepEqual(await list({ state: 'released', ...unnamed }), [[], 0])
    },
  },
  {
    name: 'what a member has not finished is kept until it is dropped; the list is by state and words, the latest first, the record by position',
    async run(create) {
      const store = await create()
      committed(await store.create(T1, creation('a', [], { title: 'Spring campaign', at: at(1) })))
      committed(
        await store.create(
          T1,
          creation('b', [], { title: 'Autumn', purpose: 'the spring archive', at: at(2) }),
        ),
      )
      committed(await store.create(T1, creation('c', [], { title: 'Other', at: at(3) })))
      const list = async (text: string, limit = 10) =>
        value(await store.list(T1, { state: 'open', text, limit })).drbs.map(drb => drb.id)
      assert.deepEqual(await list(''), [id('c'), id('b'), id('a')])
      assert.deepEqual(await list('SPRING'), [id('b'), id('a')])
      assert.deepEqual(await list('spring campaign'), [id('a')])
      assert.deepEqual(await list('', 2), [id('c'), id('b')])
      const pending = {
        drb: id('a'),
        member: m(1),
        event: 'release',
        since: at(4),
        reason: 'busy',
      } as const
      committed(await store.pending(T1, { kind: 'put', pending }))
      committed(
        await store.pending(T1, { kind: 'put', pending: { ...pending, reason: 'still busy' } }),
      )
      assert.deepEqual(value(await store.pendingOf(T1, id('a'))), [
        { ...pending, reason: 'still busy' },
      ])
      assert.deepEqual(value(await store.pendingOf(T1, id('b'))), [])
      committed(
        await store.pending(T1, { kind: 'drop', drb: id('a'), member: m(1), event: 'release' }),
      )
      assert.deepEqual(value(await store.pendingOf(T1, id('a'))), [])
      for (let n = 0; n < 4; n += 1)
        committed(
          await store.note(T1, {
            drb: id('a'),
            by: BY,
            at: at(5 + n),
            what: { kind: 'used', consumer: `s${String(n)}` },
          }),
        )
      assert.deepEqual(
        value(await store.records(T1, id('a'), 2, 2)).map(entry => entry.seq),
        [3, 4],
      )
    },
  },
  {
    name: 'a key records what one DRB gave once: asked again it answers that, another DRB is refused it, a tenant has its own keys',
    async run(create) {
      const store = await create()
      committed(await store.create(T1, creation('a')))
      committed(await store.create(T1, creation('b')))
      assert.equal(value(await store.adoption(T1, 'run-1')), null)
      const given = adoption('a', 2, 'w1')
      assert.deepEqual(committed(await store.adopt(T1, { key: 'run-1', adoption: given })), {
        kind: 'recorded',
        adoption: given,
      })
      const later = adoption('a', 3, 'w2')
      assert.deepEqual(committed(await store.adopt(T1, { key: 'run-1', adoption: later })), {
        kind: 'recalled',
        adoption: given,
      })
      assert.deepEqual(
        committed(await store.adopt(T1, { key: 'run-1', adoption: adoption('b', 1, 'w3') })),
        { kind: 'taken', drb: id('a') },
      )
      assert.deepEqual(value(await store.adoption(T1, 'run-1')), given)
      assert.equal(value(await store.adoption(T2, 'run-1')), null)
    },
  },
  {
    name: 'a delete drops what keys recorded from that DRB, and only from it; a release keeps them',
    async run(create) {
      const store = await create()
      for (const name of ['a', 'b']) committed(await store.create(T1, creation(name)))
      for (const [key, name] of [
        ['k-a', 'a'],
        ['k-b', 'b'],
        ['k-a2', 'a'],
      ] as const)
        committed(await store.adopt(T1, { key, adoption: adoption(name, 1, key) }))
      committed(await store.close(T1, closing('b')))
      assert.deepEqual(value(await store.adoption(T1, 'k-b')), adoption('b', 1, 'k-b'))
      committed(await store.close(T1, closing('a', { action: 'delete' })))
      assert.deepEqual(
        [
          value(await store.adoption(T1, 'k-a')),
          value(await store.adoption(T1, 'k-a2')),
          value(await store.adoption(T1, 'k-b')),
        ],
        [null, null, adoption('b', 1, 'k-b')],
      )
    },
  },
  {
    name: 'who still uses a DRB is the last mark of each consumer in its record, read by the consumer and by the DRB, and nothing of a deleted one',
    async run(create) {
      const store = await create()
      for (const name of ['a', 'b', 'c']) committed(await store.create(T1, creation(name)))
      const mark = (drb: string, consumer: string, kind: 'used' | 'left', minute: number) =>
        store.note(T1, { drb: id(drb), by: BY, at: at(minute), what: { kind, consumer } })
      committed(await mark('a', 's1', 'used', 2))
      committed(await mark('b', 's1', 'used', 3))
      committed(await mark('a', 's1', 'left', 4))
      committed(await mark('a', 's2', 'used', 5))
      committed(await mark('c', 's1', 'used', 6))
      committed(await mark('c', 's1', 'left', 7))
      committed(await mark('c', 's1', 'used', 8))
      const read = async () => [
        value(await store.usedBy(T1, 's1')),
        value(await store.usedBy(T1, 's2')),
        value(await store.usedBy(T1, 's3')),
        value(await store.usersOf(T1, id('a'))),
        value(await store.usersOf(T1, id('c'))),
        value(await store.usedBy(T2, 's1')),
      ]
      const before = await read()
      committed(await store.close(T1, closing('c', { action: 'delete' })))
      assert.deepEqual(
        [before, await read()],
        [
          [[id('b'), id('c')], [id('a')], [], ['s2'], ['s1'], []],
          [[id('b')], [id('a')], [], ['s2'], [], []],
        ],
      )
    },
  },
  {
    name: 'who follows what is kept by recipient, DRB and member; a commit that changes it owes one reconciling; a close ends the intents on that DRB alone and owes the removal before the closing',
    async run(make) {
      const store = await make()
      for (const name of ['a', 'b']) committed(await store.create(T1, creation(name)))
      const session = { kind: 'session', consumer: 's1' } as const
      const intent = (drb: string, member: string | null, minute: number): Intent => ({
        drb: id(drb),
        recipient: session,
        member: member === null ? null : [member as MemberId],
        level: 'weak',
        origin: { call: 'c1' },
        at: at(minute),
      })
      const entry = { type: 'changed', scope: { kind: 'subject', equals: 'x' } } as const
      const feed: Feed = {
        within: id('a'),
        member: 'm1' as MemberId,
        feed: { source: 'files.changes', entries: [entry] },
      }
      const quiet: Feed = { within: id('a'), member: 'm2' as MemberId, feed: null }
      const subscribe = (command: SubscriptionCommand) => store.subscription(T1, command)
      const intend = (i: Intent, feeds: readonly Feed[] = []) =>
        subscribe({ kind: 'intend', intent: i, feeds })
      assert.deepEqual(committed(await subscribe({ kind: 'feeds', feeds: [feed], at: at(2) })), {
        kind: 'done',
        changed: 0,
      })
      assert.deepEqual(value(await store.outbox(T1)), [])
      committed(await intend(intent('a', null, 3), [feed, quiet]))
      committed(await intend({ ...intent('a', null, 4), level: 'strong' }))
      committed(await intend(intent('a', 'm1', 5)))
      committed(await intend(intent('b', null, 6)))
      const gone = committed(await intend(intent('nothere', null, 7)))
      assert.equal(gone.kind === 'refused' && gone.refusal.code, 'not-found')
      const row: Written = {
        recipient: session,
        target: { kind: 'member', source: 'files.changes', entry },
        level: 'weak',
        origin: { call: 'c1' },
        state: 'writing',
      }
      committed(await subscribe({ kind: 'row', row }))
      committed(await subscribe({ kind: 'row', row: { ...row, state: 'refused', reason: 'no' } }))
      const adopted = [
        intent('a', null, 8),
        { ...intent('b', 'm1', 8), recipient: { kind: 'person' } as const },
      ]
      assert.deepEqual(committed(await subscribe({ kind: 'adopt', intents: adopted })), {
        kind: 'done',
        changed: 1,
      })
      assert.deepEqual(value(await store.following(T1)), {
        intents: [
          { ...intent('a', null, 4), level: 'strong' },
          intent('a', 'm1', 5),
          intent('b', null, 6),
          adopted[1],
        ],
        feeds: [feed, quiet],
        written: [{ ...row, state: 'refused', reason: 'no' }],
      })
      assert.deepEqual(value(await store.following(T2)), { intents: [], feeds: [], written: [] })
      const ids = async () => value(await store.outbox(T1)).map(item => item.id)
      assert.deepEqual(await ids(), ['subs:1', 'subs:2', 'subs:3', 'subs:4'])
      committed(await subscribe({ kind: 'feeds', feeds: [quiet], at: at(8) }))
      assert.deepEqual((await ids()).at(-1), 'subs:5')
      committed(await store.sleep(T1, { id: id('b'), to: 'sleeping', by: PERSON, at: at(9) }))
      const left = { kind: 'leave', consumer: 's1', reached: [id('b')], at: at(10) } as const
      assert.deepEqual(committed(await subscribe(left)), { kind: 'done', changed: 2 })
      assert.deepEqual(committed(await subscribe(left)), { kind: 'done', changed: 0 })
      const key = intentKey(intent('b', null, 6))
      assert.deepEqual(
        [
          committed(await subscribe({ kind: 'forget', key: 'no such key', at: at(11) })),
          committed(await subscribe({ kind: 'unrow', key: wantedKey(row) })),
          await ids(),
        ],
        [
          { kind: 'done', changed: 0 },
          { kind: 'done', changed: 1 },
          ['subs:1', 'subs:2', 'subs:3', 'subs:4', 'subs:5', 'subs:6', 'subs:7'],
        ],
      )
      committed(await store.close(T1, closing('b')))
      assert.deepEqual(
        [value(await store.following(T1)).intents, (await ids()).slice(7)],
        [[], [`unsub:${id('b')}`, `closed:${id('b')}`]],
      )
      const late = committed(await intend(intent('b', null, 13)))
      assert.equal(late.kind === 'refused' && late.refusal.code, 'released')
      assert.deepEqual(committed(await subscribe({ kind: 'forget', key, at: at(12) })), {
        kind: 'done',
        changed: 0,
      })
    },
  },
  {
    name: 'a change of what is attached is one commit: the DRB, what is kept and the key, or none of them; how it ended is kept once',
    async run(create) {
      const store = await create()
      const {
        request: _request,
        intent: _intent,
        by,
        at: when,
        ...drb
      } = creation('a', [dir('/w1')])
      const reading = markReadonly(dir('/w9'), true)
      const kept = { ref: reading, name: 'ref', directory: '/w9' }
      const record: AttachRecord = {
        done: { changed: true, stands: { kind: 'drb', drb: drb.id }, unfinished: [] },
        expected: { kind: 'none', emptied: false },
        made: drb.id,
        ended: { kind: 'open' },
      }
      const command = {
        scope: 'attached/s1',
        request: 'k1',
        intent: 'one',
        by,
        at: when,
        put: { kind: 'make', drb },
        record,
        keeps: [{ consumers: ['s1'], put: [kept], drop: [] }],
      } as const
      assert.deepEqual(committed(await store.attach(T1, command)), { kind: 'recorded', record })
      const other = { ...command, put: { kind: 'make', drb: { ...drb, id: id('b') } } } as const
      assert.deepEqual(committed(await store.attach(T1, other)), { kind: 'recalled', record })
      const conflict = committed(await store.attach(T1, { ...command, intent: 'two' }))
      assert.equal(conflict.kind === 'refused' && conflict.refusal.code, 'request-conflict')
      assert.deepEqual(
        value(await store.live(T1)).map(each => each.id),
        [drb.id],
      )

      const stale = {
        ...command,
        request: 'k2',
        put: { kind: 'adjust', id: drb.id, expected: 7, change: { remove: [m(1)] } },
        keeps: [{ consumers: ['s1'], put: [], drop: [reading] }],
      } as const
      assert.deepEqual(committed(await store.attach(T1, stale)), { kind: 'stale' })
      assert.equal(value(await store.request(T1, 'attached/s1', 'k2')), null)
      assert.deepEqual(value(await store.kept(T1, 's1')), [kept])

      const ended = { kind: 'done' } as const
      const end = { scope: 'attached/s1', request: 'k1', ended }
      committed(await store.attachEnd(T1, end))
      const refused = { kind: 'refused', refusal: refusal('late', 'too late', 'nothing') } as const
      committed(await store.attachEnd(T1, { ...end, ended: refused }))
      const { result } = value(await store.request(T1, 'attached/s1', 'k1'))!
      assert.deepEqual(result, { ...record, ended })
      assert.equal(value(await store.request(T2, 'attached/s1', 'k1')), null)
    },
  },
  {
    name: 'a place for reading only that left is kept for each session, once, with where it was last told, until it is dropped',
    async run(create) {
      const store = await create()
      const [one, two] = [markReadonly(dir('/w1'), true), markReadonly(dir('/w2'), true)]
      const kept = (ref: ResourceRef, directory: string | null) => ({ ref, name: 'ref', directory })
      const keep = async (
        consumers: readonly string[],
        put: readonly Kept[],
        drop: readonly ResourceRef[] = [],
      ) => void committed(await store.keep(T1, [{ consumers, put, drop }]))
      await keep(['s1', 's2'], [kept(two, '/b'), kept(one, '/a')])
      await keep(['s1'], [kept(two, null)])
      assert.deepEqual(value(await store.kept(T1, 's1')), [kept(one, '/a'), kept(two, '/b')])
      await keep(['s1'], [kept(two, '/moved')], [dir('/w1')])
      assert.deepEqual(value(await store.kept(T1, 's1')), [kept(two, '/moved')])
      assert.deepEqual(value(await store.kept(T1, 's2')), [kept(one, '/a'), kept(two, '/b')])
      assert.deepEqual(value(await store.kept(T2, 's2')), [])
    },
  },
]
