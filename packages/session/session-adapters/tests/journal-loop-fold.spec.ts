import { expect, it } from 'vitest'
import type { InputBatchId, LoopRecordEntry } from '@omne-harness/agent-contract'
import { emptySessionView, foldItems, type SessionJournalView } from '../src/journal/index.ts'
import { loopFold } from '../src/journal/view.ts'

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

it('folds of the loop record only what a commit added, and leaves the committed entry as it was given', () => {
  let view = emptySessionView()
  for (const index of [0, 1, 2]) view = appended(view, index)
  const before = loopFold(view.executions.get(EXECUTION)!)!
  const after = loopFold(appended(view, 3).executions.get(EXECUTION)!)!
  expect(after.calls).toHaveLength(2)
  expect(after.calls[0]).toBe(before.calls[0])
  expect(Object.isFrozen(ENTRIES[3])).toBe(false)
})
