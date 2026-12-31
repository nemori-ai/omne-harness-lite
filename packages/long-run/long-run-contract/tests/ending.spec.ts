import { describe, expect, it } from 'vitest'
import { endingOf, meet, take, type Book } from '@omne-harness/long-run-contract'
import { asking, change, EMPTY, hand, NOW, ok, said, saw, word, wrote } from './fixtures.ts'

const look = (book: Book, check: string, limit = 3) => {
  const { ending, head } = endingOf(book, { check, now: NOW, limit })
  return { kind: ending.kind, stuck: head.stuck, book: { ...book, head } }
}
const proved = (book: Book, ask: 'R1' | 'R2' | 'R3') => ok(meet(book, [{ ask, evidence: saw() }]))

describe('the check before the work ends', () => {
  it('lets it end when nothing is in the hands of the agent', () => {
    const waits = ok(hand(asking('一'), 'R1', { for: 'event', event: '放行' }))
    expect(look(EMPTY, 'a').kind).toBe('pass')
    expect(look(waits, 'a').kind).toBe('pass')
    expect(look(take(waits, [word('9')]), 'a').kind).toBe('send-on')
  })

  it('sends the agent on, once for one sight, and then lets it stop and has the person told', () => {
    const first = look(asking('一'), 'a')
    expect(first).toMatchObject({ kind: 'send-on', stuck: false })
    expect(look(first.book, 'b')).toMatchObject({ kind: 'stuck', stuck: true })
  })

  it.each([
    ['the agent wrote a file', wrote('8', '台账.csv')],
    ['others changed one', change('8', '名录.csv')],
  ])(
    'sends on again over the same asks when %s in between, as often as the limit lets it',
    (_, news) => {
      let book = asking('一')
      const kinds = ['a', 'b', 'c', 'd'].map(check => {
        const step = look(book, check, 3)
        const moved = take(step.book, [news])
        book = { ...moved, items: [] }
        return step.kind
      })
      expect(kinds).toEqual(['send-on', 'send-on', 'send-on', 'stuck'])
    },
  )

  it('starts counting anew when the person says something, and tells them again if it stops', () => {
    const stuck = look(look(asking('一'), 'a', 1).book, 'b', 1).book
    const told = { ...stuck, head: { ...stuck.head, stuck: false } }
    const spoken = said(take(told, [word('8')]), { aside: '接着干' }, '9')
    const next = look(spoken, 'c', 1)
    expect(next.kind).toBe('send-on')
    expect(look(next.book, 'd', 1)).toMatchObject({ kind: 'stuck', stuck: true })
  })

  it('answers the same check the same, however often it is asked', () => {
    const first = look(asking('一'), 'a')
    expect(look(first.book, 'a')).toEqual(first)
    const second = look(first.book, 'b')
    expect(look(second.book, 'b')).toEqual(second)
  })

  it('tells the person once for one sight', () => {
    const stuck = look(look(asking('一'), 'a').book, 'b').book
    const told = { ...stuck, head: { ...stuck.head, stuck: false } }
    expect(look(told, 'c')).toMatchObject({ kind: 'stuck', stuck: false })
    const more = said(told, { asks: [{ says: '二' }] }, '9')
    expect(look(more, 'd').kind).toBe('send-on')
  })

  it('goes on sending as long as less is left each time', () => {
    let book = asking('一', '二', '三')
    for (const [check, ask] of [
      ['a', 'R1'],
      ['b', 'R2'],
      ['c', 'R3'],
    ] as const) {
      const step = look(book, check, 1)
      expect(step.kind).toBe('send-on')
      book = proved(step.book, ask)
    }
    expect(look(book, 'd', 1).kind).toBe('pass')
  })
})
