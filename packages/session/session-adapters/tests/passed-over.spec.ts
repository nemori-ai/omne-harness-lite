import { describe, expect, it } from 'vitest'
import { decodeAgentExecutionId, decodeInputId, type InputId } from '@omne-harness/agent-contract'
import { emptySessionView, foldItems, type PublishedBatch } from '../src/journal/index.ts'
import { passedOver, takenRange } from '../src/journal/inputs.ts'
import { keptInputs } from '../src/testing/input-ranges.ts'
import { batchIdOf } from '../src/testing/journal-values.ts'
import { ok } from './fixtures/common-journal.ts'
import { evidence } from './fixtures/journal-facts.ts'

const EXECUTION = ok(decodeAgentExecutionId('exe_passed'))
const id = (name: string): InputId => ok(decodeInputId(name))
const from = { source: 'test.person' }
const BACK = null

// Four inputs a step is offered; those marked back were taken back while they waited.
describe('what a step takes of the inputs it is offered', () => {
  it.each([
    ['all of them', [from, from, from], undefined, ['a', 'b', 'c'], 3],
    ['the ones left, over the same places', [from, BACK, from], undefined, ['a', 'c'], 3],
    ['none, and still moves past them', [BACK, BACK], undefined, [], 2],
    ['at most one: the first that is left', [BACK, from, from], 1, ['b'], 2],
    ['at most two, stopping at the second', [from, BACK, from, from], 2, ['a', 'c'], 3],
    ['fewer than asked for', [BACK, from], 5, ['b'], 2],
    ['nothing when asked for none', [from, from], 0, [], 0],
  ] as const)('%s', (_name, provenance, most, taken, places) => {
    const inputs = ['a', 'b', 'c', 'd'].slice(0, provenance.length)
    const kept = keptInputs({ from: 4, inputs }, provenance, most)
    expect(kept.taken.map(item => item.input)).toEqual(taken)
    expect(kept.range).toEqual({ from: 4, to: 4 + places })
  })
})

describe('a batch that passed inputs over', () => {
  const inputs = ['in-1', 'in-2', 'in-3'].map(name => ({ id: id(name) }))
  const batch = { id: batchIdOf(EXECUTION, 0, 3), ordered: [id('in-2')] }

  it('covers the places its identity names, not those from its first input on', () => {
    expect(takenRange({ id: EXECUTION, inputs }, batch)).toEqual({ from: 0, to: 3 })
    expect(passedOver({ id: EXECUTION, inputs }, batch)).toEqual([id('in-1'), id('in-3')])
  })

  it('is the same batch when the record is folded again', () => {
    const batchOf = (pub: number, facts: PublishedBatch['facts']): PublishedBatch => ({
      execution: EXECUTION,
      envelope: { op: `op-${String(pub)}` as never, digest: 'd', rev: pub, gen: '1', kinds: [] },
      facts,
      pub,
    })
    const accepted = inputs.map((input, at) => ({
      kind: 'input.accepted' as const,
      input: input.id,
      entry: `op-in-${String(at)}` as never,
      message: { digest: 'm' } as never,
      source: null,
      priority: 'ordinary' as const,
      watermark: evidence('watermark'),
    }))
    const begun = {
      kind: 'step.begun' as const,
      step: 'step-1' as never,
      batch: { id: batch.id, watermark: evidence('watermark') },
      passed: [id('in-1'), id('in-3')],
    }
    const held = foldItems(emptySessionView(), batchOf(1, accepted)).view
    const moved = {
      kind: 'cursor.moved' as const,
      step: 'step-1' as never,
      members: { inputBatch: batch.id },
    }
    const folded = foldItems(held, batchOf(2, [begun, moved])).view
    expect(folded.executions.get(EXECUTION)?.steps.at(-1)?.batch.ordered).toEqual([id('in-2')])
  })
})
