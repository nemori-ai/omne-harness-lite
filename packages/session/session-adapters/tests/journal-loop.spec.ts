import { describe, expect, it } from 'vitest'
import type { InputBatch, LoopJournalCommit, LoopRecordEntry } from '@omne-harness/agent-contract'
import { LOOP_ADOPTION, ok, operation, operationId, scene } from './fixtures/common-journal.ts'
import { toolCall } from './fixtures/tool-call.ts'
import { rowData } from '../src/testing/session-values.ts'

const loopScene = (name: string) => scene(name, undefined, undefined, undefined, undefined, 'loop')
type Scene = Awaited<ReturnType<typeof loopScene>>
type Write = Pick<LoopJournalCommit<string>, 'append'> &
  Partial<Pick<LoopJournalCommit<string>, 'events' | 'effects' | 'caller'>>

const at = (s: Scene) => ({ ...s.access, execution: s.execution })
const read = async (s: Scene) => ok(await s.view.loopJournal.loadLoop(at(s)))
const delivered = (s: Scene) =>
  s.backend.controls
    .entriesOf(s.access.tenant, s.access.session)
    .filter(row => row.kind === 'message.delivered')
    .map(row => rowData(row)['input'])

async function commitOf(s: Scene, name: string, write: Write): Promise<LoopJournalCommit<string>> {
  return {
    ...at(s),
    operation: operation(name),
    authority: s.opened.authority,
    expected: (await read(s)).revision,
    events: [],
    effects: [],
    caller: { kind: 'none' },
    ...write,
  }
}

const append = async (s: Scene, name: string, write: Write) =>
  s.view.loopJournal.appendLoop(await commitOf(s, name, write))

async function taking(s: Scene, call: number): Promise<{ batch: InputBatch; write: Write }> {
  const { inputWatermark } = await read(s)
  const { batch } = ok(await s.view.journal.inputs({ ...at(s), watermark: inputWatermark }))
  return {
    batch,
    write: {
      append: [
        { kind: 'taken', call, batch: batch.id },
        { kind: 'fed', call, answer: { kind: 'inline', value: null } },
      ],
      events: [{ kind: 'input-taken', batch }],
    },
  }
}

const finishing = (call: number): LoopRecordEntry => ({
  kind: 'issued',
  call,
  target: { kind: 'finish', outcome: { kind: 'complete' } },
})

describe('a loop execution in the Session log', () => {
  it('opens with the adoption as its first entry; the checkpoint reads and writes refuse it', async () => {
    const s = await loopScene('loop-open')
    const loaded = await read(s)
    expect(loaded.entries).toEqual([{ kind: 'adopted', adoption: LOOP_ADOPTION }])
    expect(loaded.revision).toBe(s.opened.receipt.revision)
    expect(await s.view.journal.load(at(s))).toMatchObject({
      failure: { kind: 'invalid', field: 'execution' },
    })
    expect(ok(await s.view.status(at(s)))).toEqual({
      revision: loaded.revision,
      output: { emittedThrough: null, acknowledgedThrough: null },
    })
  })

  it('takes a batch: its entries, its input-taken event and the delivery to the Session commit together', async () => {
    const s = await loopScene('loop-take')
    const { batch, write } = await taking(s, 1)
    expect(await append(s, 'bare-take', { append: write.append })).toMatchObject({
      failure: { kind: 'invalid', field: 'events' },
    })
    expect(
      await append(s, 'bare-event', {
        append: [{ kind: 'taken', call: 1, batch: 'another' as InputBatch['id'] }],
        events: [{ kind: 'input-taken', batch }],
      }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'events' } })
    expect(delivered(s)).toEqual([])
    const receipt = ok(await append(s, 'take', write))
    expect(delivered(s)).toEqual(['input-1'])
    const loaded = await read(s)
    expect(loaded.entries.map(entry => entry.kind)).toEqual(['adopted', 'taken', 'fed'])
    expect(loaded.revision).toBe(receipt.revision)
    expect(ok(await s.view.status(at(s))).output.emittedThrough).toBe('1')
  })

  it('commits on the revision it expects, recognizes the same write and refuses another under its operation', async () => {
    const s = await loopScene('loop-revision')
    const { write } = await taking(s, 1)
    const first = await commitOf(s, 'take', write)
    const receipt = ok(await s.view.loopJournal.appendLoop(first))
    expect(ok(await s.view.loopJournal.appendLoop(first))).toEqual(receipt)
    expect(
      await s.view.loopJournal.appendLoop({ ...first, append: [first.append[0]!] }),
    ).toMatchObject({ failure: { kind: 'conflict' } })
    expect(
      await s.view.loopJournal.appendLoop({ ...first, operation: operation('stale') }),
    ).toEqual({ failure: { kind: 'changed' } })
  })

  it('refuses entries that break the record, and nothing changes', async () => {
    const s = await loopScene('loop-broken')
    const before = await read(s)
    expect(
      await append(s, 'skip', {
        append: [{ kind: 'fed', call: 3, answer: { kind: 'inline', value: null } }],
      }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'append' } })
    expect(await read(s)).toEqual(before)
  })

  it('refuses an answer that is not plain data: storage would hand back another value', async () => {
    const s = await loopScene('loop-not-data')
    const before = await read(s)
    const { write } = await taking(s, 1)
    const [taken] = write.append
    expect(
      await append(s, 'not-data', {
        ...write,
        append: [taken!, { kind: 'fed', call: 1, answer: { kind: 'inline', value: Number.NaN } }],
      }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'append' } })
    expect(await read(s)).toEqual(before)
    expect(delivered(s)).toEqual([])
  })

  it('issues a call to the outside only with its effect, and finishes only once every such call is answered or handed over', async () => {
    const s = await loopScene('loop-finish')
    ok(await append(s, 'take', (await taking(s, 1)).write))
    ok(
      await s.backend.controls.interpret({
        ...at(s),
        sequence: '1',
        operation: operationId('interpret-take'),
      }),
    )
    const tool = toolCall(s.access.tenant)
    const effect = {
      pending: tool.pending,
      action: tool.pending.action,
      authority: s.opened.authority,
    }
    const target = { kind: 'tool' as const, tool: 'tool', action: tool.pending.action }
    const issued: LoopRecordEntry = { kind: 'issued', call: 2, target }
    expect(await append(s, 'bare-issue', { append: [issued] })).toMatchObject({
      failure: { kind: 'invalid', field: 'effects' },
    })
    const blocked: LoopRecordEntry = {
      kind: 'blocked',
      call: 2,
      target,
      by: 'admission',
      reason: 'denied',
    }
    expect(await append(s, 'bare-effect', { append: [blocked], effects: [effect] })).toMatchObject({
      failure: { kind: 'invalid', field: 'effects' },
    })
    ok(await append(s, 'issue', { append: [issued], effects: [effect] }))
    const ends: LoopRecordEntry = { kind: 'finished', outcome: { kind: 'complete' } }
    expect(await append(s, 'early', { append: [finishing(3), ends] })).toMatchObject({
      failure: { kind: 'invalid', field: 'append' },
    })
    expect(await s.view.journal.readFinish?.(at(s))).toEqual({ ok: null })
    ok(
      await append(s, 'background', {
        append: [
          { kind: 'custody', call: 2, why: 'background' },
          { kind: 'fed', call: 2, answer: { kind: 'inline', value: 'backgrounded' } },
        ],
      }),
    )
    ok(await append(s, 'finish', { append: [finishing(3), ends] }))
    expect(ok(await s.view.journal.readFinish!(at(s)))).toMatchObject({
      candidate: operation('finish'),
      conclusion: { kind: 'complete' },
      obligations: null,
      failure: null,
    })
    expect(
      await append(s, 'after', {
        append: [{ kind: 'fed', call: 3, answer: { kind: 'inline', value: null } }],
      }),
    ).toEqual({ failure: { kind: 'terminal' } })
  })

  it('ends a failed loop with a reason Session reads as a node failure', async () => {
    const s = await loopScene('loop-fail')
    ok(await append(s, 'take', (await taking(s, 1)).write))
    const failure = {
      category: 'rejected' as const,
      failureKind: 'invalid' as const,
      diagnostic: 'call 3 is not the one recorded',
      at: '2026-11-28T09:00:00.000Z',
    }
    ok(
      await append(s, 'fail', {
        append: [{ kind: 'finished', outcome: { kind: 'fail', failure } }],
      }),
    )
    expect(ok(await s.view.journal.readFinish!(at(s)))).toMatchObject({
      conclusion: { kind: 'fail' },
      failure: {
        kind: 'node-failed',
        node: 'loop:careful',
        category: 'rejected',
        failureKind: 'invalid',
        diagnostic: 'call 3 is not the one recorded',
        at: failure.at,
        step: null,
      },
    })
  })
})
