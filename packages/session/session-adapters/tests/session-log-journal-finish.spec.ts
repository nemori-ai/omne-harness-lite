import { NO_STANDING } from '@omne-harness/agent-contract/testing'
import { describe, expect, it } from 'vitest'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import type { LoopRecordEntry } from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import { memoryAccess } from '@omne-harness/session-contract/testing'
import { ok, operation } from './fixtures/common-journal.ts'
import { nodeFailed } from './fixtures/finish.ts'
import { finishWrite, takeLoop } from './fixtures/loop-writes.ts'
import { admitted, applied, load, prepared } from './fixtures/main-reply.ts'
import { createSessionJournalInterpretationPlugin } from '../src/cordis/journal-interpretation.ts'
import { cordisScene, handed, sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const count = (s: SqlScene, table: string): number =>
  Number(s.controls?.select(`SELECT COUNT(*) AS n FROM ${table}`).rows[0]?.[0] ?? -1)
const kinds = (s: SqlScene): string[] =>
  (s.controls?.select(`SELECT kind FROM sl_entry ORDER BY position`).rows ?? []).map(row =>
    String(row[0]),
  )
const failed = { kind: 'fail' as const, failure: nodeFailed() }

async function interpretAll(s: SqlScene) {
  const c = await cordisScene(s)
  try {
    const interpretation = createSessionJournalInterpretationPlugin<string>({
      coordinator: async () => succeed(s.access.principal),
    })
    await c.mount(interpretation.plugin)
    const target = { tenant: s.access.tenant, session: s.access.session, execution: s.execution }
    return ok(await interpretation.interpret(target))
  } finally {
    await c.dispose()
  }
}

async function readsOfOneLoad(s: SqlScene) {
  let reads = 0
  s.rewriteReads.current = (_request, answer) => {
    reads += 1
    return answer
  }
  await load(s)
  s.rewriteReads.current = null
  return reads
}

async function workElsewhere(s: SqlScene) {
  const other = memoryAccess('tester', 'another-session')
  await s.journals.forSession(other).loopJournal.loadLoop({ ...other, execution: s.execution })
}

describe('the end of a loop record on the production session-log Journal', () => {
  for (const storage of ['double', 'real'] as const) {
    it(
      `a failed end retains the untaken input across a cold provider (${storage})`,
      { tags: storage === 'real' ? ['slow'] : [] },
      async () => {
        const s = await sqlScene(`node-failure-${storage}`, { storage })
        try {
          const opened = ok(await s.view.loopJournal.openLoop(s.openInput))
          ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
          const before = await load(s)
          const inputRead = {
            ...s.access,
            execution: s.execution,
            watermark: before.inputWatermark,
          }
          const original = ok(await s.view.journal.inputs(inputRead))
          ok(await s.view.loopJournal.appendLoop(await finishWrite(s, 'node-failure-end', failed)))
          const cold = s.fresh()
          const after = ok(await cold.loopJournal.loadLoop({ ...s.access, execution: s.execution }))
          expect(after.state).toMatchObject({ kind: 'ended', conclusion: { kind: 'fail' } })
          expect(after.entries.at(-1)).toEqual({
            kind: 'finished',
            standing: NO_STANDING,
            outcome: failed,
          })
          expect(after.inputWatermark).toEqual(before.inputWatermark)
          expect(ok(await cold.journal.inputs(inputRead))).toEqual(original)
          const events = ok(
            await cold.journal.output.read({
              ...s.access,
              execution: s.execution,
              after: null,
              limit: 100,
            }),
          )
          if (events.kind !== 'page') throw new Error('retained event page expected')
          expect(events.events.filter(event => event.body.kind === 'input-taken')).toHaveLength(0)
          expect(events.events.filter(event => event.body.kind === 'ended')).toHaveLength(1)
          await interpretAll(s)
          const work = ok(await s.port.readWork(s.access))
          expect(work.run).toMatchObject({ kind: 'terminal', terminal: { outcome: 'failed' } })
        } finally {
          await s.close()
        }
      },
    )
  }

  it('an observation of the events that started before the end receives the ended event', async () => {
    const s = await sqlScene('finish-observed')
    try {
      const opened = ok(await s.view.loopJournal.openLoop(s.openInput))
      ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
      const stop = new AbortController()
      const stream = s.view.journal.output
        .events({ ...s.access, execution: s.execution, after: null, signal: stop.signal })
        [Symbol.asyncIterator]()
      const observed = (async () => {
        for (;;) {
          const next = await stream.next()
          if (next.done) return []
          const page = ok(next.value)
          if (page.kind === 'page' && page.events.length > 0)
            return page.events.map(event => event.body.kind)
        }
      })()
      for (let turn = 0; turn < 20; turn += 1) await nextTurn()
      ok(await s.view.loopJournal.appendLoop(await finishWrite(s, 'observed-end', failed)))
      const late = new Promise<string[]>(resolve =>
        setTimeout(() => resolve(['not-observed']), 500),
      )
      expect(await Promise.race([observed, late])).toContain('ended')
      // A stream holds no replica: the book of the ended session rests like any other.
      const warm = await readsOfOneLoad(s)
      await workElsewhere(s)
      expect(await readsOfOneLoad(s)).toBeGreaterThan(warm)
      stop.abort()
      await stream.return?.()
    } finally {
      await s.close()
    }
  })

  it('a conflict of the Session check answers changed and writes nothing; after the hand-over the same end ends the record with the reply in the history', async () => {
    const s = await sqlScene('finish-pa02')
    try {
      const open = ok(await s.view.loopJournal.openLoop(s.openInput))
      const authority = open.authority
      await takeLoop(s)
      const request = await prepared(s, authority, 'model-reply')
      ok(
        await s.view.loopJournal.appendLoop(
          await applied(s, authority, request, admitted(request)),
        ),
      )
      const end = await finishWrite(s, 'end')
      const ready = await load(s)
      const before = { rows: count(s, 'sl_entry'), records: count(s, 'er_operation') }

      expect(await s.view.loopJournal.appendLoop(end)).toEqual({ failure: { kind: 'changed' } })
      expect((await load(s)).revision).toBe(ready.revision)
      expect((await load(s)).state.kind).not.toBe('ended')
      expect(count(s, 'sl_entry')).toBe(before.rows)
      expect(count(s, 'er_operation')).toBe(before.records)

      expect((await interpretAll(s)).committed).toBeGreaterThan(0)
      expect(kinds(s)).toContain('run.batch-taken')
      ok(await s.view.loopJournal.appendLoop(end))
      const after = await load(s)
      expect(after.state).toMatchObject({ kind: 'ended', conclusion: { kind: 'complete' } })
      expect(kinds(s)).toContain('message.assistant')
    } finally {
      await s.close()
    }
  })
})

// The end owes one observer; what it concluded comes after the end.
const OBSERVED: readonly LoopRecordEntry[] = [
  {
    kind: 'agent-member',
    call: 1,
    point: 'after_terminal',
    action: null,
    index: 0,
    conclusion: { output: { kind: 'observed' } },
  },
  {
    kind: 'agent-passed',
    call: 1,
    point: 'after_terminal',
    action: null,
    outcome: 'go',
    effect: null,
  },
]

it('reclaims terminal working records while retaining the end, its observation and their receipts in SQL', async () => {
  setFlagsFromString('--expose-gc')
  const gc: unknown = runInNewContext('gc')
  if (typeof gc !== 'function') throw new Error('GC is required for the lifetime assertion')
  const s = await sqlScene('terminal-working-copy')
  try {
    const opened = ok(await s.view.loopJournal.openLoop(s.openInput))
    ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
    const end = await finishWrite(s, 'end-working-copy', failed)
    const observer: LoopRecordEntry = {
      kind: 'agent-pass',
      call: 1,
      point: 'after_terminal',
      action: null,
      chain: ['witness'],
    }
    // The finish call the observer passes on, then the end.
    const issued: LoopRecordEntry = {
      kind: 'issued',
      call: 1,
      target: { kind: 'finish', outcome: failed },
    }
    const input = { ...end, append: [issued, observer, ...end.append] }
    const warmReads = await readsOfOneLoad(s)
    const ended = ok(await s.view.loopJournal.appendLoop(input))
    // The end reads the whole record once; checked last, so the rest of the case still runs: a load
    // after that reads no more than before the end.
    const fullRead = await readsOfOneLoad(s)
    const readsAfterEnd = await readsOfOneLoad(s)
    await workElsewhere(s)
    async function snapshotWeakly() {
      const parts: WeakRef<object>[] = []
      const visit = (value: unknown) => {
        if (typeof value !== 'object' || value === null) return
        parts.push(new WeakRef(value))
        for (const item of Object.values(value)) visit(item)
      }
      const snapshot = await load(s)
      visit(snapshot)
      return { parts, weak: new WeakRef(snapshot.entries) }
    }
    const { parts, weak } = await snapshotWeakly()
    expect(parts.length).toBeGreaterThan(10)
    await workElsewhere(s)
    for (let round = 0; round < 4; round++) {
      await nextTurn()
      gc()
    }
    expect(weak.deref()).toBeUndefined()
    expect(parts.filter(part => part.deref() !== undefined)).toHaveLength(0)
    expect(ok(await s.view.loopJournal.appendLoop(input))).toEqual(ended)
    const recovered = await load(s)
    expect(recovered.state.kind).toBe('ended')
    expect(recovered.entries.filter(entry => entry.kind === 'agent-pass')).toEqual([observer])
    expect(
      ok(await s.fresh().loopJournal.loadLoop({ ...s.access, execution: s.execution })),
    ).toEqual(recovered)
    const record = { ...end, operation: operation('observe'), append: [...OBSERVED] }
    const receipt = ok(await s.view.loopJournal.appendLoop(record))
    expect(ok(await s.fresh().loopJournal.appendLoop(record))).toEqual(receipt)
    const confirmed = ok(
      await s.fresh().loopJournal.loadLoop({ ...s.access, execution: s.execution }),
    )
    expect(confirmed.entries.slice(-2)).toEqual(OBSERVED)
    expect(fullRead).toBeGreaterThan(warmReads)
    expect(readsAfterEnd).toBe(warmReads)
  } finally {
    await s.close()
  }
})
