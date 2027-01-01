import { describe, expect, it } from 'vitest'
import {
  againstOf,
  againstRequest,
  wordsToHold,
  type Quotes,
} from '@omne-harness/long-run-contract'

const QUOTES: Quotes = { W1: '没叫动手别动手', W2: '下一单' }
const choice = (fits: number, w1: number, w2 = 0) => ({
  type: 'choice',
  choice: fits > w1 ? 'fits' : 'W1',
  probabilities: { fits, W1: w1, W2: w2 },
})

describe('what one request asks', () => {
  it('is, for each ask, which word it goes against, over every word as it was said', () => {
    const asked = againstRequest([{ no: 3, says: '修第二单' }], QUOTES)
    expect(asked?.state).toEqual({ said: QUOTES, latest: 'W2' })
    expect(Object.keys(asked?.questions ?? {})).toEqual(['R3'])
    expect(asked?.questions['R3']?.instructions['written']).toBe('修第二单')
    expect(Object.keys(asked?.questions['R3']?.criteria ?? {})).toEqual(['fits', 'W1', 'W2'])
  })

  it('is nothing without an ask, or where no word could be read', () => {
    expect(againstRequest([], QUOTES)).toBeNull()
    expect(againstRequest([{ no: 1, says: '修' }], {})).toBeNull()
  })

  it('stays within the size a decision takes, however long the line is, with the longest words cut first', () => {
    const quotes: Quotes = Object.fromEntries(
      wordsToHold(2000).map(no => [`W${no}`, no === 1 ? '短的一句' : '长'.repeat(20_000)]),
    )
    const asks = Array.from({ length: 90 }, (_, no) => ({ no: no + 1, says: '改'.repeat(240) }))
    const asked = againstRequest(asks, quotes)
    expect(Buffer.byteLength(JSON.stringify(asked))).toBeLessThan(262_144)
    expect(asked?.state.said['W1']).toBe('短的一句')
  })

  it('has the first words of a long line, which set out how the work is done, and the last', () => {
    expect(wordsToHold(3)).toEqual([1, 2, 3])
    const kept = wordsToHold(500)
    expect([kept.length, kept[0], kept[19], kept[20], kept.at(-1)]).toEqual([80, 1, 20, 441, 500])
  })
})

describe('an answer', () => {
  it('goes against the likeliest word once it is likely enough, even where fitting is likelier', () => {
    expect(againstOf({ R3: choice(0.75, 0.2, 0.05) }, QUOTES, 0.2)).toEqual([
      { ask: 'R3', word: 'W1', says: '没叫动手别动手' },
    ])
    expect(againstOf({ R3: choice(0.85, 0.15) }, QUOTES, 0.2)).toEqual([])
    expect(againstOf({ R3: choice(0.6, 0.1, 0.3) }, QUOTES, 0.2)).toMatchObject([{ word: 'W2' }])
  })

  it('without likelihoods is its choice', () => {
    expect(againstOf({ R1: { type: 'choice', choice: 'W2' } }, QUOTES, 0.2)).toEqual([
      { ask: 'R1', word: 'W2', says: '下一单' },
    ])
    expect(againstOf({ R1: { type: 'choice', choice: 'fits' } }, QUOTES, 0.2)).toEqual([])
  })

  it('that is a refusal, or names no word there is, says nothing', () => {
    expect(againstOf({ R1: { type: 'refusal' } }, QUOTES, 0.2)).toEqual([])
    expect(againstOf({ R1: { type: 'choice', choice: 'W9' } }, QUOTES, 0.2)).toEqual([])
  })
})
