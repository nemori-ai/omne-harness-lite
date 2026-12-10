import { describe, expect, it } from 'vitest'
import type { LoopRecordEntry } from '@omne-harness/agent-contract'
import { FACT_MAX_BYTES } from '../src/journal/facts.ts'
import { loadedLoopEntry, storedLoopEntry } from '../src/journal/loop-entries.ts'
import { canonical } from '../src/testing/canonical.ts'

describe('the loop record entries that hold no free values (C208, C216)', () => {
  it('keeps a withdrawal and the end of a live call whole in the fact, with no block', () => {
    const entries: LoopRecordEntry[] = [
      { kind: 'withdrawing', call: 2, of: 1 },
      { kind: 'live-ended', call: 1 },
    ]
    for (const entry of entries) {
      expect(storedLoopEntry(entry)).toEqual({ entry, values: null, blobs: [] })
      expect(loadedLoopEntry(entry, null, new Map())).toEqual(entry)
    }
  })
})

describe('the end of an execution, with the standing it ended on (C408)', () => {
  it('keeps the standing of a graph of any size in the block, the fact under its bound', () => {
    const exits = Array.from({ length: 400 }, (_, at) => ({
      node: `node-${String(at)}`,
      exit: 'done',
      to: `node-${String(at + 1)}`,
      times: at % 3,
    }))
    const entry: LoopRecordEntry = {
      kind: 'finished',
      outcome: { kind: 'complete' },
      standing: {
        exits,
        shares: [{ node: 'each', returned: 1, raised: 0, withdrawn: 0 }],
        stopped: [{ node: 'node-7', times: 1 }],
      },
    }
    const stored = storedLoopEntry(entry)
    const fact = { kind: 'loop.entry', index: 40, entry: stored.entry, values: stored.values }
    expect(Buffer.byteLength(canonical(fact), 'utf8')).toBeLessThanOrEqual(FACT_MAX_BYTES)
    expect(loadedLoopEntry(stored.entry, stored.values, new Map(stored.blobs))).toEqual(entry)
  })
})
