import { expect, it } from 'vitest'
import type { InputBatchId, LoopRecordEntry } from '@omne-harness/agent-contract'
import { LOOP_RECORD_SCHEMA } from '@omne-harness/agent-contract'
import { lastingCopy } from '@omne-harness/canonical-json/record'
import { emptySessionView, foldItems, type SessionJournalView } from '../src/journal/index.ts'
import { loadedLoopEntry, storedLoopEntry } from '../src/journal/loop-entries.ts'
import { loopFold, type ExecutionView } from '../src/journal/view.ts'
import { loopProgressOf } from '../src/testing/execution-progress.ts'

const EXECUTION = 'exe_loop' as never
const ENTRIES: readonly LoopRecordEntry[] = [
  {
    kind: 'adopted',
    adoption: { name: 'careful', version: 'sha256:v1', attendance: 'attended', closing: 'custody' },
  },
  { kind: 'taken', call: 1, batch: 'batch-1' as InputBatchId },
  { kind: 'fed', call: 1, answer: { kind: 'inline', value: null } },
  { kind: 'taken', call: 2, batch: 'batch-2' as InputBatchId },
]

const appended = (view: SessionJournalView, index: number): SessionJournalView => {
  const pub = index + 1
  const envelope = {
    op: `op-${String(pub)}` as never,
    digest: `d-${String(pub)}`,
    rev: 0,
    gen: '1',
    kinds: [],
  }
  const facts = [{ kind: 'loop.entry' as const, index, entry: ENTRIES[index]!, values: null }]
  return foldItems(view, { execution: EXECUTION, envelope, facts, pub }).view
}

const ASKED: readonly LoopRecordEntry[] = [
  ENTRIES[0]!,
  ...[1, 2, 3].flatMap((call): LoopRecordEntry[] => [
    { kind: 'taken', call, batch: `batch-${call}` as InputBatchId },
    { kind: 'fed', call, answer: { kind: 'inline', value: { heard: `answer ${call}` } } },
  ]),
]

/** The execution as each write leaves it: skeletons in the view, what they blank in the blocks. */
function* written(entries: readonly LoopRecordEntry[]) {
  const blobs = new Map<string, unknown>()
  let view = emptySessionView()
  for (const [index, given] of entries.entries()) {
    const stored = storedLoopEntry(given)
    for (const [digest, value] of stored.blobs) blobs.set(digest, value)
    const pub = index + 1
    const envelope = { op: `op-${pub}` as never, digest: `d-${pub}`, rev: 0, gen: '1', kinds: [] }
    const { entry, values } = stored
    const facts = [{ kind: 'loop.entry' as const, index, entry, values }]
    view = foldItems(view, { execution: EXECUTION, envelope, facts, pub }).view
    const opened = { schema: LOOP_RECORD_SCHEMA, definition: null }
    const own = { ...view.executions.get(EXECUTION)!, opened } as unknown as ExecutionView
    yield { own, blobs, given }
  }
}

it('reads the record back after every write without folding again what it had, though the skeletons are folded between', () => {
  const calls: unknown[] = []
  for (const { own, blobs } of written(ASKED.map(entry => lastingCopy(entry)))) {
    const { view } = loopProgressOf(own, blobs)!
    loopFold(own)
    if (view.calls[0]?.fed === true) calls.push(view.calls[0])
  }
  expect(calls).toHaveLength(5)
  expect(new Set(calls).size).toBe(1)
})

it('reads an entry back as the very object that was written, and one object ever after when it comes from the store', () => {
  for (const { own, blobs, given } of written(ASKED.map(entry => lastingCopy(entry))))
    expect(loopProgressOf(own, blobs)!.entries.at(-1)).toBe(given)
  const stored = storedLoopEntry(structuredClone(ASKED[2]!))
  const kept = new Map(stored.blobs)
  const read = loadedLoopEntry(stored.entry, stored.values, kept)
  expect(read).toEqual(ASKED[2])
  expect(loadedLoopEntry(stored.entry, stored.values, kept)).toBe(read)
})

it('reads the block a skeleton names now, not the one it named before', () => {
  const [first, second] = ['one', 'two'].map(heard =>
    storedLoopEntry({ kind: 'fed', call: 1, answer: { kind: 'inline', value: { heard } } }),
  )
  const kept = new Map([...first!.blobs, ...second!.blobs])
  loadedLoopEntry(first!.entry, first!.values, kept)
  expect(loadedLoopEntry(first!.entry, second!.values, kept)).toMatchObject({
    answer: { value: { heard: 'two' } },
  })
})

it('folds of the loop record only what a commit added, and leaves the committed entry as it was given', () => {
  let view = emptySessionView()
  for (const index of [0, 1, 2]) view = appended(view, index)
  const before = loopFold(view.executions.get(EXECUTION)!)!
  const after = loopFold(appended(view, 3).executions.get(EXECUTION)!)!
  expect(after.calls).toHaveLength(2)
  expect(after.calls[0]).toBe(before.calls[0])
  expect(Object.isFrozen(ENTRIES[3])).toBe(false)
})
