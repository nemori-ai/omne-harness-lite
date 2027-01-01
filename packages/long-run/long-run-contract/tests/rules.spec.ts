import { describe, expect, it } from 'vitest'
import {
  ASKED_BYTES,
  askedBlock,
  endingOf,
  endingText,
  meet,
  record,
  standsOf,
  take,
  type Book,
} from '@omne-harness/long-run-contract'
import {
  asking,
  EMPTY,
  hand,
  holding,
  NOW,
  ok,
  refused,
  reply,
  said,
  saw,
  word,
} from './fixtures.ts'

const RULE = '每办完一单，在单子上留一句话'
const book = holding(RULE, '修好第一单')
const rulesOf = (each: Book) => standsOf(each, NOW).rules.map(({ id }) => id)
const endOf = (each: Book) => endingOf(each, { check: 'a', now: NOW, limit: 3 }).ending.kind

describe('what holds for all the work', () => {
  it('is in nobody’s hands, and keeps no work from ending', () => {
    expect(rulesOf(book)).toEqual(['R2'])
    expect(standsOf(book, NOW).open.map(({ id }) => id)).toEqual(['R1'])
    expect(endOf(book)).toBe('send-on')
    expect(endOf(ok(meet(book, [{ ask: 'R1', evidence: saw() }])))).toBe('pass')
    expect(endOf(holding(RULE))).toBe('pass')
  })

  it.each([
    ['said to be met', (b: Book) => meet(b, [{ ask: 'R2', evidence: saw() }])],
    ['put off to a time', (b: Book) => hand(b, 'R2', { for: 'time', until: NOW })],
    ['put off to an event', (b: Book) => hand(b, 'R2', { for: 'event', event: '发版' })],
    [
      'opened again',
      (b: Book) =>
        record(
          take(b, [word('5')]),
          { words: 'new', reopens: [{ ask: 'R2', why: '第二单没留' }] },
          '5r',
        ),
    ],
  ])('cannot be %s', (_, does) => {
    expect(refused(does(book))).toEqual({ kind: 'holds', ask: 'R2' })
  })

  it('that says more holds at once in its new wording; what would end it waits for the person', () => {
    const stricter = said(book, { changes: [{ ask: 'R2', says: `${RULE}，不超过两行` }] }, '5')
    expect(rulesOf(stricter)).toEqual(['R2'])
    const lets = { kind: 'drop' } as const
    const wait = {
      for: 'person',
      call: 'call-1',
      question: 'drop',
      ifNoAnswer: 'kept',
      lets,
    } as const
    const alone = holding(RULE)
    const asked = ok(hand(alone, 'R1', wait))
    expect(rulesOf(ok(reply(asked, 'call-1', { kind: 'kept' }, '9')))).toEqual(['R1'])
    expect(rulesOf(ok(reply(asked, 'call-1', { kind: 'let' }, '9')))).toEqual([])
    const looser = { ...wait, lets: { kind: 'looser', says: '大的才留' } } as const
    const let_ = ok(reply(ok(hand(alone, 'R1', looser)), 'call-1', { kind: 'let' }, '9'))
    expect(standsOf(let_, NOW).rules.map(({ ask }) => ask.says)).toEqual(['大的才留'])
  })

  it('stays in front of the model whatever is met, before the asks and within the same bytes', () => {
    const done = ok(meet(book, [{ ask: 'R1', evidence: saw() }]))
    expect(askedBlock(done, NOW)).toMatchObject({ rules: [`R2 ${RULE}`], asks: [], more: 0 })
    expect(askedBlock(asking('修好第一单'), NOW)).not.toHaveProperty('rules')
    const many = said(EMPTY, {
      asks: Array.from({ length: 60 }, (_, no) => ({
        says: `${String(no)}${'长'.repeat(300)}`,
        ...(no % 2 === 0 ? { holds: true as const } : {}),
      })),
    })
    const block = askedBlock(many, NOW)
    expect(Buffer.byteLength(JSON.stringify(block))).toBeLessThanOrEqual(ASKED_BYTES)
    expect((block.rules?.length ?? 0) + block.asks.length + block.more).toBe(60)
    expect(block.rules?.length).toBeGreaterThan(0)
    expect(block.asks.length).toBeGreaterThan(0)
  })

  it('is named where the agent is asked before it stops, and only where there is one', () => {
    expect(endingText(standsOf(book, NOW), {})).toContain('Throughout, R2 hold')
    expect(endingText(standsOf(asking('修好第一单'), NOW), {})).not.toContain('Throughout')
  })
})
