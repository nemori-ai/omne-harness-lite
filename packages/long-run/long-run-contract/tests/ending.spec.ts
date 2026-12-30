import { describe, expect, it } from 'vitest'
import { endingOf, hand, meet, take, type Book } from '@omne-harness/long-run-contract'
import { asking, EMPTY, NOW, ok, said, saw, word } from './fixtures.ts'

const look = (book: Book, check: string, limit = 3) => {
  const { ending, head } = endingOf(book, { check, now: NOW, limit })
  return { kind: ending.kind, stuck: head.stuck, book: { ...book, head } }
}
const proved = (book: Book, ask: 'R1' | 'R2' | 'R3') => ok(meet(book, [{ ask, evidence: saw() }]))

describe('the check before the work ends', () => {
  it('lets it end when nothing is in the hands of the agent', () => {
    const waits = ok(hand(asking('一'), ['R1'], { for: 'event', event: '放行' }))
    expect(look(EMPTY, 'a').kind).toBe('pass')
    expect(look(waits, 'a').kind).toBe('pass')
    expect(look(take(waits, [word('9')]), 'a').kind).toBe('send-on')
  })

  it('sends the agent on, once for one sight, and then lets it stop and has the person told', () => {
    const first = look(asking('一'), 'a')
    expect(first).toMatchObject({ kind: 'send-on', stuck: false })
    expect(look(first.book, 'b')).toMatchObject({ kind: 'stuck', stuck: true })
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

  it('stops sending after so many times in a row that left as much', () => {
    let book = asking('一')
    const kinds = ['a', 'b', 'c', 'd'].map((check, index) => {
      const step = look(book, check, 3)
      book = said(
        step.book,
        { changes: [{ ask: 'R1', says: `第 ${String(index)} 版` }] },
        `9${String(index)}`,
      )
      return step.kind
    })
    expect(kinds).toEqual(['send-on', 'send-on', 'send-on', 'stuck'])
  })
})
