import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { countKeys } from '../src/index.ts'

const typed = (text: string) =>
  [...text].map((chars, at) => ({ t: at * 60e6, kind: 'typed', chars }))
const keys = (text: string, late = 5) =>
  [...text].map((chars, at) => ({ t: at * 60e6 + late * 1e6, kind: 'key', chars }))

describe('countKeys', () => {
  it('has them all, and how late the latest was', () => {
    expect(countKeys(typed('asdf'), keys('asdf', 12))).toEqual({
      sent: 4,
      arrived: 4,
      lost: [],
      strange: [],
      latestMs: 12,
    })
  })

  it.each([
    ['one that never came', 'asdfg', 'asfg', [2], []],
    ['the last ones', 'asdf', 'as', [2, 3], []],
    ['one nobody typed', 'asdf', 'asXdf', [], ['X']],
    ['two that changed places', 'asdf', 'adsf', [1], ['s']],
    ['all of them', 'as', '', [0, 1], []],
  ])('tells %s', (_name, sent, got, lost, strange) => {
    expect(countKeys(typed(sent), keys(got))).toMatchObject({ lost, strange })
  })

  it('loses exactly as many as were taken out', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme-ascii', maxLength: 40 }), fc.nat(), (text, seed) => {
        const kept = [...text].filter((_, at) => (seed >> (at % 30)) % 2 === 0).join('')
        const count = countKeys(typed(text), keys(kept))
        expect(count.lost).toHaveLength([...text].length - [...kept].length)
        expect(count.strange).toEqual([])
      }),
    )
  })
})
