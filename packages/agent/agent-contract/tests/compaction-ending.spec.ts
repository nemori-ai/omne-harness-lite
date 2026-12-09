import { describe, expect, it } from 'vitest'
import {
  compactionDisposition,
  type CompactionDisposition,
  type CompactionEnding,
  type CompactionSource,
} from '../src/compaction-ending.ts'

type Row = readonly [CompactionEnding, CompactionDisposition]
const say = (next: CompactionDisposition['next'], note: CompactionDisposition['note'] = null) => ({
  next,
  note,
})

// Table C-3 of the design: how a compaction ended, by the source it was called for. One case for each cell.
const TABLE: Readonly<Record<CompactionSource, readonly Row[]>> = {
  budget: [
    ['adopted', say('prepare-again')],
    ['nothing-to-compact', say('end-cannot-fit')],
    ['failed', say('end-compaction-failed')],
    ['cancelled', say('as-controlled')],
    ['unavailable', say('retry')],
    ['unknown', say('recall')],
    ['adoption-refused', say('record-refusal')],
  ],
  requested: [
    ['adopted', say('prepare-again', 'compacted')],
    ['nothing-to-compact', say('go-on', 'nothing-to-compact')],
    ['failed', say('go-on', 'failed')],
    ['cancelled', say('as-controlled')],
    ['unavailable', say('cancel-then-go-on')],
    ['unknown', say('recall')],
    ['adoption-refused', say('record-refusal-then-go-on')],
  ],
  'before-prefix-change': [
    ['adopted', say('prepare-again')],
    ['nothing-to-compact', say('go-on')],
    ['failed', say('go-on', 'failed')],
    ['cancelled', say('as-controlled')],
    ['unavailable', say('cancel-then-go-on')],
    ['unknown', say('recall')],
    ['adoption-refused', say('record-refusal-then-go-on')],
  ],
}

describe.each(Object.entries(TABLE))('a compaction called for %s', (source, rows) => {
  it.each(rows)('that ended %s', (ending, disposition) => {
    expect(compactionDisposition(source as CompactionSource, ending)).toEqual(disposition)
  })
})

describe('a compaction not called for the budget', () => {
  it('never ends the execution, whatever its ending', () => {
    const endings = TABLE.budget.map(([ending]) => ending)
    for (const source of ['requested', 'before-prefix-change'] as const)
      for (const ending of endings)
        expect(compactionDisposition(source, ending).next, `${source} ${ending}`).not.toMatch(
          /^end-/u,
        )
  })
})
