import { describe, expect, it } from 'vitest'
import {
  advances,
  batchOf,
  emptyExecutionView,
  fold,
  foldAll,
  viewDigest,
  type ExecutionView,
  type FactBody,
  type PublishedBatch,
} from '../src/journal/index.ts'
import { evidence, ok, scene } from './fixtures/common-journal.ts'
import { askedOf, commitOf, nextCall } from './fixtures/loop-writes.ts'

type Scene = Awaited<ReturnType<typeof scene>>

async function agree(s: Scene) {
  const facts = s.view.controls.facts()
  expect(viewDigest(foldAll(facts.log))).toBe(viewDigest(facts.view))
  const loaded = ok(await s.view.loopJournal.loadLoop({ ...s.access, execution: s.execution }))
  const folded = facts.view.executions.get(s.execution)!
  expect(String(folded.revision)).toBe(loaded.revision)
  expect(folded.loop.map(item => item.entry)).toEqual(loaded.entries)
  return { facts, loaded }
}

describe('the commands of the memory Journal append their facts', () => {
  it('each write is one batch; the log folds to the held view, its revision and record; an append that adds nothing writes no batch', async () => {
    const s = await scene('command-facts')
    const opened = await agree(s)
    expect(opened.facts.log).toHaveLength(1)

    const move = await commitOf(s, 'move', { append: [askedOf(nextCall(opened.loaded), 'move')] })
    const moved = ok(await s.view.loopJournal.appendLoop(move))
    const afterMove = await agree(s)
    expect(afterMove.facts.log).toHaveLength(2)
    const batch = afterMove.facts.log.at(-1)!
    expect(batch.envelope.op).toBe(moved.operation)
    expect(batch.facts.map(fact => fact.kind)).toEqual(['loop.entry'])
    expect(moved.evidence.record.endsWith(`/${s.execution}/pub/${batch.pub}`)).toBe(true)

    const same = await commitOf(s, 'same', { append: [] })
    expect(await s.view.loopJournal.appendLoop(same)).toMatchObject({
      failure: { kind: 'invalid', field: 'append' },
    })
    expect((await agree(s)).facts.log).toHaveLength(2)
    expect(ok(await s.view.loopJournal.appendLoop(move))).toEqual(moved)
    expect(s.view.controls.facts().log).toHaveLength(2)
  })
})

const execution = 'exec-rules' as never
const step = 'exec-rules/step/1' as never
function published(
  view: ExecutionView,
  facts: FactBody[],
  kinds: readonly 'message'[] = [],
  pub = 1,
) {
  const built = batchOf(
    view,
    { op: `op-${pub}` as never, digest: `d-${pub}`, rev: 0, gen: '1', kinds },
    facts,
  )
  if (!('envelope' in built)) throw new Error(JSON.stringify(built))
  return { ...built, pub } satisfies PublishedBatch
}

describe('the batch rules of the command migration, with their negative controls', () => {
  it('a joint commit without a fact of its own advances the revision; the bare envelope does not', () => {
    const view = emptyExecutionView(execution)
    expect(advances(published(view, [], ['message']))).toBe(true)
    expect(advances(published(view, []))).toBe(false)
    const after = fold(
      { head: 0, executions: new Map([[execution, { ...view, revision: 3 }]]) },
      published(view, [], ['message']),
    )
    expect(after.executions.get(execution)!.revision).toBe(4)
  })

  it('a step takes a second input batch; the same batch twice is refused', () => {
    const batch = (at: number) => ({
      id: `${String(execution)}/batch/${String(at)}-${String(at)}` as never,
      watermark: evidence(`watermark/${String(at)}`),
    })
    const first = published(emptyExecutionView(execution), [
      { kind: 'step.begun', step, batch: batch(0) },
      { kind: 'cursor.moved', step, members: { inputBatch: batch(0).id } },
    ])
    const view = fold({ head: 0, executions: new Map() }, first).executions.get(execution)!
    const second = batchOf(
      view,
      { op: 'op-2' as never, digest: 'd-2', rev: 0, gen: '1', kinds: [] },
      [{ kind: 'step.begun', step, batch: batch(1) }],
    )
    expect('envelope' in second).toBe(true)
    const repeated = batchOf(
      view,
      { op: 'op-3' as never, digest: 'd-3', rev: 0, gen: '1', kinds: [] },
      [{ kind: 'step.begun', step, batch: batch(0) }],
    )
    expect(repeated).toMatchObject({ kind: 'repeated' })
  })

  it('an account delivery of a consumption follows its result; a second result is refused', () => {
    const received = (delivery: 'result' | 'account', record: string): FactBody => ({
      kind: 'result.received',
      consumption: 'consumption-1' as never,
      delivery: record,
      result: {
        producer: 'model',
        call: 'call-1',
        version: '1',
        delivery,
        source: evidence(record),
      },
      consumer: { owner: 'agent', work: 'w', position: 'p', purpose: 'main' } as never,
      custody: { digest: record, size: 1 },
      saved: evidence(`saved/${record}`),
      material: null,
    })
    const view = fold(
      { head: 0, executions: new Map() },
      // The step still waits on the call: its checkpoint holds the consumption.
      published(emptyExecutionView(execution), [
        { kind: 'hold.changed', step, held: [['consumption', 'consumption-1']], released: [] },
        received('result', 'r-1'),
      ]),
    ).executions.get(execution)!
    const account = batchOf(
      view,
      { op: 'op-2' as never, digest: 'd-2', rev: 0, gen: '1', kinds: [] },
      [received('account', 'a-1')],
    )
    expect('envelope' in account).toBe(true)
    const again = batchOf(
      view,
      { op: 'op-3' as never, digest: 'd-3', rev: 0, gen: '1', kinds: [] },
      [received('result', 'r-2')],
    )
    expect(again).toMatchObject({ kind: 'repeated' })
  })
})
