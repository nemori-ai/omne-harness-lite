import { describe, expect, it } from 'vitest'
import type { LoopRecordEntry } from '@omne-harness/agent-contract'
import { loadedLoopEntry, storedLoopEntry } from '../src/journal/loop-entries.ts'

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
