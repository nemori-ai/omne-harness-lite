import * as fc from 'fast-check'
import { expect, it } from 'vitest'
import type { AgentPass, LoopRecordEntry, LoopRecordView } from '@omne-harness/agent-contract'
import { conclusionsOf } from '../src/engine/passes.ts'
import {
  asideOf,
  repliesBrokenInARow,
  handedOff,
  lastReplyRejected,
  owedReminder,
  stopsAsked,
} from '../src/engine/reading.ts'

type Entry = Readonly<Record<string, unknown>>
const CALLS = 4
const POINTS = ['before_model_call', 'after_model_call'] as const

const fedWith = (call: number, answer: Entry): Entry => ({ kind: 'fed', call, answer })
const member = (call: number, point: string, index: number, output: Entry | null): Entry => ({
  kind: 'agent-member',
  call,
  point,
  action: null,
  index,
  conclusion: { output },
})

const entry = fc
  .record({
    call: fc.integer({ min: 1, max: CALLS }),
    point: fc.constantFrom(...POINTS),
    index: fc.integer({ min: 0, max: 1 }),
    pick: fc.integer({ min: 0, max: 11 }),
  })
  .map(({ call, point, index, pick }): Entry => {
    const said = { id: `${String(call)}-${point}-${String(index)}` }
    const kinds: readonly Entry[] = [
      fedWith(call, { kind: 'received' }),
      fedWith(call, { kind: 'rejected' }),
      fedWith(call, { kind: 'truncated', source: 'stream-broken' }),
      fedWith(call, { kind: 'truncated', source: 'output-budget' }),
      fedWith(call, { kind: 'failed', cause: { kind: 'no-reply' }, diagnostic: 'gone' }),
      fedWith(call, { kind: 'handed-off' }),
      fedWith(call, { kind: 'inline', value: null }),
      member(call, point, index, null),
      member(call, point, index, { kind: 'stop', terminal: 'cancelled' }),
      member(call, point, index, { kind: 'stop', terminal: 'failed', reason: 'no' }),
      member(call, point, index, { kind: 'inject', message: said }),
      { kind: 'member', call, index, conclusion: { output: { kind: 'inject', message: said } } },
    ]
    return kinds[pick]!
  })

const view = {
  calls: Array.from({ length: CALLS }, (_, at) =>
    at === CALLS - 1
      ? { kind: 'pass', call: at + 1, point: 'heard', fed: true, reminded: [0] }
      : { kind: 'issued', call: at + 1, target: { kind: 'model' }, fed: true },
  ),
  passes: Array.from({ length: CALLS }, (_, at) =>
    POINTS.map((point, n) => ({
      call: at + 1,
      point,
      action: null,
      outcome: 'go',
      reminded: at === 0 ? [n] : [],
    })),
  ).flat(),
} as unknown as LoopRecordView

const readings = (entries: readonly Entry[]) => {
  const record = entries as unknown as readonly LoopRecordEntry[]
  return {
    aside: asideOf(record),
    stops: stopsAsked(record),
    handedOff: handedOff(record),
    rejected: lastReplyRejected(record),
    broken: repliesBrokenInARow(view, record),
    owed: owedReminder(view, record),
    concluded: view.passes.map(pass => conclusionsOf(record, pass as AgentPass)),
  }
}

it('reads of a record that grew, was cut or parted what it reads of a copy never seen before', () => {
  const grown = fc.record({
    entries: fc.array(entry, { minLength: 1, maxLength: 30 }),
    cuts: fc.array(fc.tuple(fc.nat(30), entry), { maxLength: 4 }),
  })
  fc.assert(
    fc.property(grown, ({ entries, cuts }) => {
      const lists = [
        ...entries.map((_, at) => entries.slice(0, at + 1)),
        ...cuts.map(([at, other]) => [...entries.slice(0, at), other]),
        entries,
      ]
      for (const list of lists) expect(readings(list)).toEqual(readings(structuredClone(list)))
    }),
  )
})

it('answers each reading by the entries it is about', () => {
  const [call, point] = [1, 'before_model_call'] as const
  const cancelled = member(call, point, 0, { kind: 'stop', terminal: 'cancelled' })
  const failed = fedWith(2, { kind: 'failed', cause: { kind: 'no-reply' }, diagnostic: 'gone' })
  const stopped = member(call, point, 1, { kind: 'stop', terminal: 'failed', reason: 'no' })
  const broken = fedWith(2, { kind: 'truncated', source: 'stream-broken' })
  expect(readings([cancelled, failed, stopped])).toMatchObject({
    aside: { kind: 'no-reply', from: 2 },
    stops: [{ key: 'loop-1-before_model_call-stop-0' }],
  })
  expect(readings([stopped, failed])).toMatchObject({ aside: { kind: 'extension-stop', from: 1 } })
  expect(readings([fedWith(1, { kind: 'received' }), broken, { ...broken }])).toMatchObject({
    broken: 2,
    rejected: false,
  })
  expect(readings([broken, fedWith(1, { kind: 'rejected' })])).toMatchObject({
    broken: 0,
    rejected: true,
  })
  expect(readings([fedWith(1, { kind: 'handed-off' })])).toMatchObject({ handedOff: true })
})
