import { describe, expect, it } from 'vitest'
import {
  letsOf,
  record,
  saidAlready,
  type Book,
  type Recording,
} from '@omne-harness/long-run-contract'
import { asking, holding, ok, said, standingOf } from './fixtures.ts'

const LOOSER = { ask: 'R1', says: '只看第一单', looser: true } as const
const given = (more: Partial<Recording> = {}): Recording => ({
  words: ['W1'],
  changes: [LOOSER],
  drops: ['R2'],
  ...more,
})

describe('what went against their words and may go without a card', () => {
  const book = asking('修第一单', '提交第一单')

  it('is all of it, where the record rests on a word of theirs, new or with its outcome', () => {
    expect(saidAlready(book, given(), ['R1', 'R2'])).toEqual(['R1', 'R2'])
    const withNew = said(book, { aside: '好' }, '5')
    expect(saidAlready(withNew, given({ words: ['W2', 'W1'] }), ['R1'])).toEqual(['R1'])
  })

  it('is so as well where that word had its outcome long ago, and the book at hand has it no more', () => {
    const gone: Book = { ...book, items: [] }
    expect(saidAlready(gone, given(), ['R1', 'R2'])).toEqual(['R1', 'R2'])
    for (const only of [given({ drops: [] }), given({ changes: [] }), given()])
      expect(ok(record(gone, only, '7', ['R1', 'R2'])).items).toEqual([])
    expect(saidAlready(gone, given({ words: ['C1'] }), ['R1'])).toEqual([])
  })

  it.each<readonly [string, Book, Recording]>([
    ['it rests on no word', book, given({ words: [] })],
    ['nothing new was said', book, given({ words: 'new' })],
    ['it rests on a word nobody said', book, given({ words: ['W9'] })],
    ['it rests on a changed file', book, given({ words: ['C1'] })],
  ])('is nothing where %s', (_, from, recording) => {
    expect(saidAlready(from, recording, ['R1', 'R2'])).toEqual([])
  })

  it('is never what holds for all the work', () => {
    const ruled = holding('每单都留一句话', '修第一单')
    expect(saidAlready(ruled, given(), ['R1', 'R2'])).toEqual(['R1'])
  })
})

describe('a record of what they said already', () => {
  const book = asking('修第一单', '提交第一单')

  it('stands at once, and leaves nothing for the person to let', () => {
    const next = ok(record(book, given(), '7', ['R1', 'R2']))
    expect(next.asks[0]?.says).toBe('只看第一单')
    expect([standingOf(next)?.kind, standingOf(next, 2)?.kind]).toEqual(['open', 'dropped'])
    expect(letsOf(given(), ['R1', 'R2'])).toEqual([])
  })

  it('leaves the rest as it was, for the person to let', () => {
    const next = ok(record(book, given(), '7', ['R1']))
    expect([next.asks[0]?.says, next.asks[1]?.says]).toEqual(['只看第一单', '提交第一单'])
    expect(standingOf(next, 2)?.kind).not.toBe('dropped')
    expect(letsOf(given(), ['R1'])).toEqual([{ ask: 'R2', lets: { kind: 'drop' } }])
    expect(letsOf(given())).toEqual([
      { ask: 'R1', lets: { kind: 'looser', says: '只看第一单' } },
      { ask: 'R2', lets: { kind: 'drop' } },
    ])
    expect(letsOf({ changes: [{ ask: 'R1', says: '只看' }] })).toEqual([])
  })
})
