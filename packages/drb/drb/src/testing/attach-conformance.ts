import assert from 'node:assert/strict'
import { markReadonly, refusal, type Kept, type ResourceRef } from '@omne-harness/drb-contract'
import type { AttachRecord } from '../transactions/attach.ts'
import type { NewDrb } from '../transactions/manage.ts'
import {
  T1,
  T2,
  id,
  m,
  dir,
  committed,
  value,
  creation,
  closing,
  type StoreCase,
} from './store-cases.ts'

export const attachConformance: readonly StoreCase[] = [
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
        done: { changed: true, stands: { kind: 'drb', drb: drb.id }, along: [], unfinished: [] },
        expected: { kind: 'none', emptied: false },
        made: drb.id,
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
      const unused = closing('a', { unused: true })
      const early = committed(await store.close(T1, unused))
      assert.equal(early.kind === 'refused' && early.refusal.code, 'in-use')

      const ended = { kind: 'done' } as const
      const end = { scope: 'attached/s1', request: 'k1', ended, release: null }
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
    name: 'a DRB made for a session that did not select it is released in the commit that keeps how that ended, and never while it is owed or has a title',
    async run(create) {
      const store = await create()
      const make = async (name: string, naming: object) => {
        const { request: _r, intent: _i, by, at: when, title: _t, ...drb } = creation(name, [])
        const command = {
          consumer: 's1',
          scope: 'attached/s1',
          request: name,
          intent: name,
          by,
          at: when,
          put: { kind: 'make', drb: { ...drb, ...naming } as NewDrb },
          record: {
            done: {
              changed: true,
              stands: { kind: 'drb', drb: drb.id },
              along: [],
              unfinished: [],
            },
            expected: { kind: 'none', emptied: false },
            made: drb.id,
            ended: { kind: 'open' },
          },
          keeps: [],
        } as const
        assert.equal(committed(await store.attach(T1, command)).kind, 'recorded')
      }
      const ended = { kind: 'refused', refusal: refusal('late', 'too late', 'nothing') } as const
      const endOf = async (name: string) =>
        committed(
          await store.attachEnd(T1, {
            scope: 'attached/s1',
            request: name,
            ended,
            release: closing(name, { unused: true }),
          }),
        )
      const open = async () => {
        const live = value(await store.live(T1)).filter(each => each.life.state === 'open')
        return live.map(each => each.id)
      }
      await make('a', { title: '', onlyFor: 's1' })
      await make('b', { title: 'Named since' })
      assert.equal((await endOf('a'))?.kind, 'closed')
      assert.equal((await endOf('b'))?.kind, 'refused')
      assert.deepEqual(await open(), [id('b')])
      const kinds = value(await store.records(T1, id('a'), 0, 9)).map(each => each.what.kind)
      assert.deepEqual(kinds, ['created', 'released'])
      const left = value(await store.outbox(T1)).filter(item => item.kind === 'select')
      assert.deepEqual(left, [])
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
      assert.deepEqual([...value(await store.keptFor(T1))].sort(), ['s1', 's2'])
      await keep(['s1'], [], [dir('/w2')])
      assert.deepEqual(value(await store.keptFor(T1)), ['s2'])
      assert.deepEqual(value(await store.kept(T2, 's2')), [])
    },
  },
]
