import { describe, expect, it } from 'vitest'
import type { LoopRecordEntry } from '@omne-harness/agent-contract'
import { asideOf, handedOff } from '../src/engine/reading.ts'
import { handoffAdmitted } from '../src/engine/compact-steps.ts'
import { OFFICIAL_GRAPH } from '../src/official-loop/graph.ts'
import { OFFICIAL_LOOP } from '../src/official-loop/index.ts'

const ADMITTED = { canHandoff: true, protected: [], barriers: [] }

describe('a compaction that advises a handoff', () => {
  it('keeps the two official loop graphs as they were: no node or edge speaks of a handoff', () => {
    expect(OFFICIAL_LOOP.version).toBe(
      'sha256:6ffe54ab2ae796f6fb32a739a3c382def57fc657246a75bcc01bb08ed97ee4f8',
    )
    const text = JSON.stringify(OFFICIAL_GRAPH)
    expect(text).not.toMatch(/handoff|handed/i)
  })

  it('is admitted only when the frozen history allows it and nothing open stays', () => {
    expect(handoffAdmitted({ ...ADMITTED, canHandoff: true })).toBe(true)
    expect(handoffAdmitted({ ...ADMITTED, canHandoff: false })).toBe(false)
    expect(handoffAdmitted({ protected: [], barriers: [] })).toBe(false)
    expect(handoffAdmitted({ ...ADMITTED, protected: ['r1'] as never })).toBe(false)
    expect(handoffAdmitted({ ...ADMITTED, barriers: ['r2'] as never })).toBe(false)
    expect(
      handoffAdmitted({ canHandoff: true, protected: ['r1'] as never, barriers: ['r2'] as never }),
    ).toBe(false)
  })

  it('reads the handed-off answer as an end of the run, not as a failure of it', () => {
    const handed: LoopRecordEntry = {
      kind: 'fed',
      call: 3,
      answer: { kind: 'handed-off', consumption: 'compaction/c1' as never, diagnostic: 'sensor' },
    }
    const inline: LoopRecordEntry = {
      kind: 'fed',
      call: 2,
      answer: { kind: 'inline', value: { ok: true } },
    }
    const failed: LoopRecordEntry = {
      kind: 'fed',
      call: 4,
      answer: {
        kind: 'failed',
        consumption: null,
        cause: { kind: 'cannot-fit', reason: 'protected-floor' },
        diagnostic: 'floor',
      },
    }
    expect(handedOff([inline, handed])).toBe(true)
    expect(handedOff([inline, failed])).toBe(false)
    expect(handedOff([])).toBe(false)
    expect(asideOf([inline, handed])).toBeNull()
    expect(asideOf([inline, handed, failed])).toMatchObject({ kind: 'cannot-fit', from: 4 })
  })
})
