import { lastingCopy } from '@omne-harness/canonical-json/record'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  foldLoopRecord,
  loopRecordFold,
  type InputBatchId,
  type LoopRecordEntry,
  type LoopRecordView,
} from '@omne-harness/agent-contract'

const ADOPTED: LoopRecordEntry = {
  kind: 'adopted',
  adoption: { name: 'careful', version: 'sha256:v1', attendance: 'attended', closing: 'custody' },
}
const taken = (call: number, batch = `batch-${call}`): LoopRecordEntry => ({
  kind: 'taken',
  call,
  batch: batch as InputBatchId,
})
const fed = (call: number): LoopRecordEntry => ({
  kind: 'fed',
  call,
  answer: { kind: 'inline', value: null },
})
const cancelled: LoopRecordEntry = { kind: 'cancelled', control: 'stop' as never }

/** Calls taken and answered one after another, as entries that can never change. */
const recordOf = (calls: number): readonly LoopRecordEntry[] =>
  [ADOPTED, ...Array.from({ length: calls }, (_, at) => [taken(at + 1), fed(at + 1)]).flat()].map(
    entry => lastingCopy(structuredClone(entry)),
  )

const viewOf = (entries: readonly LoopRecordEntry[]): LoopRecordView => {
  const folded = foldLoopRecord(entries)
  if (!('ok' in folded)) throw new Error(JSON.stringify(folded.failure))
  return folded.ok
}

describe('folding a record again', () => {
  it('answers the same view for the same entries, in whatever list they come', () => {
    const record = recordOf(3)
    expect(viewOf([...record])).toBe(viewOf(record))
  })

  it('folds only what a record gained: what it held before stays the very same', () => {
    const record = recordOf(3)
    const before = viewOf(record.slice(0, 5))
    const after = viewOf(record)
    expect(after.calls).toHaveLength(3)
    expect(after.calls[0]).toBe(before.calls[0])
    expect(after.length).toBe(7)
  })

  it('copies only the lists an entry changes: a longer record costs its other lists nothing', () => {
    const record = recordOf(4)
    const before = viewOf(record.slice(0, -1))
    const after = viewOf(record)
    const changed = Object.keys(before).filter(
      name => after[name as keyof LoopRecordView] !== before[name as keyof LoopRecordView],
    )
    expect(changed.toSorted()).toEqual(['calls', 'fed', 'length'])
    expect(Object.isFrozen(after.calls) && Object.isFrozen(after.fed)).toBe(true)
    expect(Object.keys(after)).not.toContain('owned')
  })

  it('keeps a record read in two forms that begin with the same entry, one fold for each form', () => {
    const record = recordOf(3)
    const bare = [record[0]!, ...record.slice(1).map(entry => lastingCopy(structuredClone(entry)))]
    const foldBare = loopRecordFold()
    const [whole, skeletons] = [viewOf(record.slice(0, 5)), foldBare(bare.slice(0, 5))]
    if (!('ok' in skeletons)) throw new Error('the record folds')
    expect(viewOf(record).calls[0]).toBe(whole.calls[0])
    expect(foldBare(bare)).toMatchObject({ ok: { length: 7 } })
    const again = foldBare(bare)
    expect('ok' in again && again.ok.calls[0]).toBe(skeletons.ok.calls[0])
  })

  it('says what a fold of a copy says, whichever beginning, continuation or broken end comes next', () => {
    const record = recordOf(6)
    const ends = [
      [],
      [lastingCopy(taken(9))],
      [lastingCopy(cancelled)],
      [lastingCopy(cancelled), lastingCopy(cancelled)],
      [lastingCopy(ADOPTED)],
      [taken(1, 'another')],
    ]
    const read = fc.record({
      length: fc.integer({ min: 0, max: record.length }),
      end: fc.constantFrom(...ends),
    })
    fc.assert(
      fc.property(fc.array(read, { minLength: 1, maxLength: 12 }), reads => {
        for (const { length, end } of reads) {
          const entries = [...record.slice(0, length), ...end]
          // A copy that is not frozen is never kept, so it is folded from its first entry every time.
          expect(foldLoopRecord(entries)).toEqual(foldLoopRecord(structuredClone(entries)))
        }
      }),
    )
  })

  it('reads a list that its owner went on filling', () => {
    const record = recordOf(2)
    const filling = record.slice(0, 3)
    viewOf(filling)
    filling.push(...record.slice(3))
    expect(viewOf(filling).calls).toHaveLength(2)
  })

  it('reads an entry that can still change again', () => {
    const [adopted] = recordOf(0)
    const open = structuredClone(taken(1)) as { batch: string } & LoopRecordEntry
    viewOf([adopted!, open])
    open.batch = 'batch-later'
    expect(viewOf([adopted!, open]).calls[0]).toMatchObject({ batch: 'batch-later' })
  })

  it('gives a view that no reader can change for the next one', () => {
    const view = viewOf(recordOf(1))
    expect(() => (view.calls as unknown[]).pop()).toThrow(TypeError)
    expect(() => Object.assign(view.calls[0]!, { fed: false })).toThrow(TypeError)
    expect(() => Object.assign(view, { length: 0 })).toThrow(TypeError)
  })
})
