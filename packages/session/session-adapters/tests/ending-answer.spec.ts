import { describe, expect, it } from 'vitest'
import { endingAnswerOf } from '../src/testing/journal-loop-compaction.ts'

describe('the answer a compaction result that does not go on is fed with', () => {
  it('is a handoff for an advised handoff and a failure otherwise', () => {
    expect(endingAnswerOf({ compaction: { ending: 'handoff-advised' } })).toBe('handed-off')
    expect(endingAnswerOf({ compaction: { ending: 'failed' } })).toBe('failed')
    expect(endingAnswerOf({})).toBe('failed')
  })
})
