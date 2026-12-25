import assert from 'node:assert/strict'
import { refusal } from '@omne-harness/drb-contract'
import type { AttachRecord } from '../transactions/attach.ts'
import {
  PERSON,
  T1,
  T2,
  id,
  m,
  dir,
  committed,
  value,
  creation,
  type StoreCase,
} from './store-cases.ts'

export const attachConformance: readonly StoreCase[] = [
  {
    name: 'a change of what is attached is one commit: the DRB and the key, or none of them; how it ended is kept once',
    async run(create) {
      const store = await create()
      const {
        request: _request,
        intent: _intent,
        by,
        at: when,
        ...drb
      } = creation('a', [dir('/w1')])
      const record: AttachRecord = {
        done: {
          changed: true,
          stands: { kind: 'drb', drb: drb.id },
          along: [],
          unfinished: [],
          freed: [],
        },
        expected: { kind: 'none', emptied: false },
        made: drb.id,
        frees: [{ mark: 'one', allows: null }],
        ended: { kind: 'open' },
      }
      const command = {
        consumer: 's1',
        scope: 'attached/s1',
        request: 'k1',
        intent: 'one',
        by,
        at: when,
        put: { kind: 'make', drb },
        record,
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
      } as const
      assert.deepEqual(committed(await store.attach(T1, stale)), { kind: 'stale' })
      assert.equal(value(await store.request(T1, 'attached/s1', 'k2')), null)

      const owed = value(await store.outbox(T1))
      assert.deepEqual(
        owed.map(({ id: _id, ...item }) => item),
        [
          {
            kind: 'select',
            drb: drb.id,
            consumer: 's1',
            scope: 'attached/s1',
            request: 'k1',
            by,
            at: when,
          },
        ],
      )
      const ended = { kind: 'done' } as const
      const end = { scope: 'attached/s1', request: 'k1', ended }
      committed(await store.attachEnd(T1, end))
      const refused = { kind: 'refused', refusal: refusal('late', 'too late', 'nothing') } as const
      committed(await store.attachEnd(T1, { ...end, ended: refused }))
      const { result } = value(await store.request(T1, 'attached/s1', 'k1'))!
      assert.deepEqual(result, { ...record, ended })
      assert.deepEqual(value(await store.outbox(T1)), [])
      assert.equal(value(await store.request(T2, 'attached/s1', 'k1')), null)
    },
  },
  {
    name: 'one that says it is not used is asleep and listed nowhere, unless anything was recorded since who uses it was read',
    async run(create) {
      const store = await create()
      const { title: _title, ...drb } = creation('a', [dir('/w1')])
      committed(await store.create(T1, { ...drb, title: '', onlyFor: 's1' } as never))
      const note = async (consumer: string, kind: 'used' | 'left') =>
        committed(
          await store.note(T1, { drb: id('a'), by: drb.by, at: drb.at, what: { kind, consumer } }),
        )
      await note('s1', 'used')
      await note('s1', 'left')
      const read = value(await store.usedEver(T1, id('a')))
      assert.deepEqual(read, { seq: 3, consumers: ['s1'] })
      const hide = { id: id('a'), to: 'sleeping', unused: true, by: PERSON, at: drb.at } as const
      const listed = async () =>
        value(await store.list(T1, { state: 'open', text: '', limit: 9, unnamed: true })).drbs
          .length
      const unnamed = async () =>
        value(await store.list(T1, { state: 'open', text: '', limit: 9 })).unnamed

      await note('s2', 'used')
      assert.equal(committed(await store.sleep(T1, { ...hide, seenSeq: read.seq })).kind, 'moved')
      assert.deepEqual([await listed(), await unnamed()], [1, 1])
      const { seq, consumers } = value(await store.usedEver(T1, id('a')))
      assert.deepEqual(consumers, ['s1', 's2'])
      assert.equal(committed(await store.sleep(T1, { ...hide, seenSeq: seq })).kind, 'changed')
      assert.deepEqual([await listed(), await unnamed()], [0, 0])
      assert.equal(value(await store.get(T1, id('a')))?.life.state, 'open')
      const wake = { id: id('a'), to: 'awake', by: PERSON, at: drb.at } as const
      assert.equal(committed(await store.sleep(T1, wake)).kind, 'changed')
      assert.deepEqual([await listed(), await unnamed()], [1, 1])
    },
  },
]
