import { describe, expect, it } from 'vitest'
import { parseRecordEntryRef, type RecordEntryRef } from '@omne-harness/message'
import { coverablePrefix, type CompactionHistory } from '../src/index.ts'
import { sampleCompactionInput } from '../src/testing.ts'

const ref = (text: string): RecordEntryRef => {
  const parsed = parseRecordEntryRef(text)
  if (parsed === null) throw new Error(text)
  return parsed
}
const refs = (...texts: string[]) => texts.map(ref)

function history(
  logOrder: readonly string[],
  barriers: readonly string[] = [],
  pairings: readonly Readonly<{ result: string; call: string | null }>[] = [],
): CompactionHistory {
  return {
    ...sampleCompactionInput().history,
    logOrder: refs(...logOrder),
    barriers: refs(...barriers),
    base: {
      kind: 'initial',
      pairings: pairings.map(({ result, call }) => ({
        result: ref(result),
        call: call === null ? null : ref(call),
      })),
    },
  }
}

describe('what a compaction may cover', () => {
  it('is the whole log when no work stands open behind a barrier', () => {
    expect(coverablePrefix(history(['1', '2', '3']))).toEqual(refs('1', '2', '3'))
  })

  it('ends before the first barrier, though entries the model sees come after it', () => {
    expect(coverablePrefix(history(['1', '44', '54', '69', '70'], ['69']))).toEqual(
      refs('1', '44', '54'),
    )
  })

  it('never ends between a call and its result: a pair the barrier splits pulls the end back before the call', () => {
    const split = history(['1', '2', '3', '9', '4'], ['9'], [{ result: '4', call: '3' }])
    expect(coverablePrefix(split)).toEqual(refs('1', '2'))
  })

  it('pulls back again while a pull back splits an earlier pair, in whatever order the pairs come', () => {
    const pairs = [
      { result: '3', call: '2' },
      { result: '4', call: '3' },
    ]
    expect(coverablePrefix(history(['1', '2', '3', '9', '4'], ['9'], pairs))).toEqual(refs('1'))
  })

  it('pulls back before a call whose result is not in this log', () => {
    expect(
      coverablePrefix(history(['1', '2', '3', '9'], ['9'], [{ result: '8', call: '2' }])),
    ).toEqual(refs('1'))
  })

  it('keeps a result whose call lies under an earlier summary, and a pair the end does not split', () => {
    const pairs = [
      { result: '3', call: null },
      { result: '2', call: '1' },
    ]
    expect(coverablePrefix(history(['1', '2', '3', '9'], ['9'], pairs))).toEqual(
      refs('1', '2', '3'),
    )
  })

  it('is empty when the log begins with a barrier', () => {
    expect(coverablePrefix(history(['9', '1'], ['9']))).toEqual([])
  })
})
