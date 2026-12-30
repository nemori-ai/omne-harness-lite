import { describe, expect, it } from 'vitest'
import { judgeNeededCompaction } from '../src/compaction-codec.ts'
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
    ['handoffs-spent', say('end-cannot-fit')],
    ['failed', say('end-compaction-failed')],
    ['cancelled', say('as-controlled')],
    ['unavailable', say('retry')],
    ['unknown', say('recall')],
    ['adoption-refused', say('record-refusal')],
    ['handoff-advised', say('end-handed-off')],
  ],
  requested: [
    ['adopted', say('prepare-again', 'compacted')],
    ['nothing-to-compact', say('go-on', 'nothing-to-compact')],
    ['handoffs-spent', say('go-on', 'handoffs-spent')],
    ['failed', say('go-on', 'failed')],
    ['cancelled', say('as-controlled')],
    ['unavailable', say('cancel-then-go-on')],
    ['unknown', say('recall')],
    ['adoption-refused', say('record-refusal-then-go-on', 'failed')],
    ['handoff-advised', say('end-handed-off')],
  ],
  'before-rewrite': [
    ['adopted', say('prepare-again')],
    ['nothing-to-compact', say('go-on')],
    ['handoffs-spent', say('go-on')],
    ['failed', say('go-on')],
    ['cancelled', say('as-controlled')],
    ['unavailable', say('cancel-then-go-on')],
    ['unknown', say('recall')],
    ['adoption-refused', say('record-refusal-then-go-on')],
    ['handoff-advised', say('end-handed-off')],
  ],
}

describe.each(Object.entries(TABLE))('a compaction called for %s', (source, rows) => {
  it.each(rows)('that ended %s', (ending, disposition) => {
    expect(compactionDisposition(source as CompactionSource, ending)).toEqual(disposition)
  })
})

describe('a compaction not called for the budget', () => {
  it('never ends the execution, whatever its ending', () => {
    const endings = TABLE.budget.map(([ending]) => ending).filter(e => e !== 'handoff-advised')
    for (const source of ['requested', 'before-rewrite'] as const)
      for (const ending of endings)
        expect(compactionDisposition(source, ending).next, `${source} ${ending}`).not.toMatch(
          /^end-/u,
        )
  })
})

describe('a compaction advised to hand off', () => {
  it('ends the execution as handed off for every source', () => {
    for (const source of ['budget', 'requested', 'before-rewrite'] as const)
      expect(compactionDisposition(source, 'handoff-advised')).toEqual(say('end-handed-off'))
  })
})

describe('a saved preparation that needs compaction', () => {
  const evidence = { owner: 'test', record: 'r', revision: '1', digest: 'sha256:e' }
  const adoption = { owner: 'test', name: 'preparation', revision: '1', digest: 'd' }
  const before = {
    kind: 'needs-compaction',
    id: 'model-1',
    purpose: 'main',
    position: { owner: 'agent', work: 'exec-1', position: 'model-1', purpose: 'main' },
    source: evidence,
    state: { kind: 'string', value: 'nine tokens' },
    schema: adoption,
    original: { input: evidence, alterations: [], beforeModelCall: null },
    input: { source: evidence, schema: adoption, digest: 'sha256:input' },
  }

  it('keeps what it was called for, each of the three', () => {
    for (const calledFor of ['budget', 'requested', 'before-rewrite'])
      expect(judgeNeededCompaction({ ...before, calledFor })).toEqual({
        ok: { ...before, calledFor },
      })
  })

  it('reads as called for by the budget when it was saved before compactions had a source', () => {
    expect(judgeNeededCompaction(before)).toEqual({ ok: { ...before, calledFor: 'budget' } })
  })

  it('is refused with a source outside the closed set', () => {
    expect(judgeNeededCompaction({ ...before, calledFor: 'whim' })).toEqual({
      failure: { field: 'calledFor', reason: 'type' },
    })
  })
})
