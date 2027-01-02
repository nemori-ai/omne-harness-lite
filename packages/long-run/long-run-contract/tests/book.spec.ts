import { describe, expect, it } from 'vitest'
import {
  meet,
  record,
  standsOf,
  take,
  type Book,
  type Let,
  type Wait,
} from '@omne-harness/long-run-contract'
import {
  asking,
  change,
  EMPTY,
  hand,
  reply,
  NOW,
  ok,
  refused,
  said,
  saw,
  standingOf,
  word,
  wrote,
} from './fixtures.ts'

const person = (lets: Let | null = null): Wait => ({
  for: 'person',
  call: 'call-1',
  question: '按哪天算？',
  ifNoAnswer: '按签约日算',
  lets,
})
const OPEN = { kind: 'open', back: null }
const open = asking('录进台账')
const asked = ok(hand(open, 'R1', person()))
const waiting = ok(hand(open, 'R1', { for: 'event', event: '财务放行' }))
const met = ok(meet(open, [{ ask: 'R1', evidence: saw() }]))
const dropped = ok(
  reply(ok(hand(open, 'R1', person({ kind: 'drop' }))), 'call-1', { kind: 'let' }, '9'),
)

describe('what one ask can become', () => {
  const tighten = (book: Book) =>
    record(
      take(book, [word('5')]),
      { words: 'new', changes: [{ ask: 'R1', says: '带千分位' }] },
      '5r',
    )
  it.each([
    ['open', open],
    ['asked', asked],
    ['waiting', waiting],
    ['met', met],
  ])(
    'a new wording of an ask that is %s puts it with the agent, as another revision, and keeps the one before',
    (_name, book) => {
      const next = ok(tighten(book))
      expect(next.asks[0]).toMatchObject({
        says: '带千分位',
        was: '录进台账',
        revision: 2,
        since: '5r',
        standing: OPEN,
      })
    },
  )

  it('a question that no longer matters is to be taken off the screen', () => {
    expect(ok(tighten(asked)).head.stops).toEqual(['call-1'])
    expect(ok(tighten(met)).head.stops).toEqual([])
  })

  it('an ask that was dropped takes nothing more', () => {
    const gone = { kind: 'dropped', ask: 'R1' }
    expect(standingOf(dropped)).toEqual({ kind: 'dropped' })
    expect(refused(tighten(dropped))).toEqual(gone)
    expect(refused(meet(dropped, [{ ask: 'R1', evidence: saw() }]))).toEqual(gone)
    expect(refused(hand(dropped, 'R1', person()))).toEqual(gone)
  })

  it('evidence takes an ask that waits on a time or an event, not one the person is asked about', () => {
    expect(standingOf(ok(meet(waiting, [{ ask: 'R1', evidence: saw() }])))).toMatchObject({
      kind: 'met',
    })
    expect(refused(meet(asked, [{ ask: 'R1', evidence: saw() }]))).toEqual({
      kind: 'with-the-person',
      ask: 'R1',
    })
  })

  it('is asked about once at a time, and the same call may ask again', () => {
    expect(ok(hand(asked, 'R1', person()))).toEqual(asked)
    expect(refused(hand(asked, 'R1', { ...person(), call: 'call-2' } as Wait))).toEqual({
      kind: 'with-the-person',
      ask: 'R1',
    })
    expect(refused(hand(asked, 'R1', { for: 'event', event: 'x' }))).toEqual({
      kind: 'with-the-person',
      ask: 'R1',
    })
  })

  it('is taken back only while it waits, and is as met as it was before', () => {
    expect(standingOf(ok(hand(asked, 'R1', null)))).toEqual(OPEN)
    expect(ok(hand(asked, 'R1', null)).head.stops).toEqual(['call-1'])
    expect(refused(hand(open, 'R1', null))).toEqual({ kind: 'not-waiting', ask: 'R1' })
    const about = ok(hand(met, 'R1', person({ kind: 'drop' })))
    expect(standingOf(ok(hand(about, 'R1', null)))).toEqual({ kind: 'met', evidence: saw() })
  })

  it('names the asks there are when it is given one there is not', () => {
    expect(refused(meet(asking('一', '二'), [{ ask: 'R7', evidence: saw() }]))).toEqual({
      kind: 'no-such-ask',
      ask: 'R7',
      have: ['R1', 'R2'],
    })
  })
})

describe('the answer of the person', () => {
  const about = (lets: Let | null, book = open) => ok(hand(book, 'R1', person(lets)))
  it('lets go of an ask or loosens it only when it was asked for just that', () => {
    expect(standingOf(ok(reply(about({ kind: 'drop' }), 'call-1', { kind: 'let' }, '9')))).toEqual({
      kind: 'dropped',
    })
    const looser = ok(
      reply(about({ kind: 'looser', says: '大致录一下' }), 'call-1', { kind: 'let' }, '9'),
    )
    expect(looser.asks[0]).toMatchObject({
      says: '大致录一下',
      was: '录进台账',
      revision: 2,
      since: '9',
    })
    expect(standingOf(ok(reply(about(null), 'call-1', { kind: 'let' }, '9')))).toEqual(OPEN)
  })

  it('leaves the ask as it stood when they keep it, met when it was met', () => {
    expect(standingOf(ok(reply(about({ kind: 'drop' }), 'call-1', { kind: 'kept' }, '9')))).toEqual(
      OPEN,
    )
    expect(
      standingOf(ok(reply(about({ kind: 'drop' }, met), 'call-1', { kind: 'kept' }, '9'))),
    ).toEqual({ kind: 'met', evidence: saw() })
  })

  it('comes back with their words, and the ask is with the agent', () => {
    expect(
      standingOf(ok(reply(about(null), 'call-1', { kind: 'said', what: '按签约日算' }, '9'))),
    ).toEqual({
      kind: 'open',
      back: { by: 'person', why: '按签约日算' },
    })
  })

  it('counts once, and not at all for a call the ask does not wait on', () => {
    const once = ok(reply(asked, 'call-1', { kind: 'said', what: 'x' }, '9'))
    expect(ok(reply(once, 'call-1', { kind: 'said', what: 'y' }, '9'))).toEqual(once)
    expect(ok(reply(asked, 'call-2', { kind: 'let' }, '9'))).toEqual(asked)
  })

  it('given in the conversation takes the card away', () => {
    const next = said(asked, { answers: ['R1'] }, '5')
    expect(next.head.stops).toEqual(['call-1'])
    expect(standingOf(next)).toMatchObject({ kind: 'open', back: { by: 'person' } })
    expect(
      refused(record(take(open, [word('5')]), { words: 'new', answers: ['R1'] }, '5r')),
    ).toEqual({ kind: 'not-asked', ask: 'R1' })
  })

  it('may come with a new wording in the same words', () => {
    const next = said(asked, { answers: ['R1'], changes: [{ ask: 'R1', says: '按签约日算' }] }, '5')
    expect(next.asks[0]).toMatchObject({ says: '按签约日算', standing: OPEN })
    expect(next.head.stops).toEqual(['call-1'])
  })
})

describe('words and changes', () => {
  it('are numbered as they came, each kind on its own, and each needs an outcome', () => {
    const book = take(EMPTY, [word('1'), change('2', '名录.csv'), word('3')])
    expect(standsOf(book, NOW).items.map(({ id }) => id)).toEqual(['W1', 'C1', 'W2'])
    expect(book.head).toMatchObject({ through: '3', words: 2, changes: 1 })
  })

  it('stand together or not at all', () => {
    const book = take(open, [word('5')])
    const given = {
      words: 'new',
      asks: [{ says: '第二件' }],
      changes: [{ ask: 'R9', says: 'x' }],
    } as const
    expect(refused(record(book, given, '5r'))).toMatchObject({ kind: 'no-such-ask', ask: 'R9' })
    expect(book.asks).toHaveLength(1)
  })

  it('are what an ask changes by: how far the work is changes none', () => {
    const changes = [{ ask: 'R1', says: '录到第 40 份' }] as const
    const refusal = { kind: 'nobody-said', asks: ['R1'] }
    const book = take(open, [change('5', '名录.csv')])
    expect(refused(record(open, { words: 'new', changes }, '6'))).toEqual(refusal)
    expect(refused(record(book, { words: 'new', changes }, '6'))).toEqual(refusal)
    const spoken = take(book, [word('6')])
    expect(refused(record(spoken, { words: ['C1'], changes }, '7'))).toEqual(refusal)
    expect(standsOf(ok(record(spoken, { words: ['W2'], changes }, '7')), NOW).open).toMatchObject([
      { ask: { says: '录到第 40 份' } },
    ])
  })

  it('are not needed to ask the person for less', () => {
    const changes = [{ ask: 'R1', says: '大致录一遍', looser: true }] as const
    expect(record(open, { words: 'new', changes }, '6')).toHaveProperty('ok')
  })

  it('become what the record says, in the ids it touched and its own words', () => {
    const book = take(open, [word('5'), change('6', '名录.csv')])
    const next = ok(
      record(book, { words: ['W2'], asks: [{ says: '二' }], drops: ['R1'], aside: '顺带' }, '7'),
    )
    expect(next.items.filter(item => item.at >= '5').map(item => item.became)).toEqual([
      'R2 R1; 顺带',
      null,
    ])
  })

  it('may be only talk, but something has to be said of them', () => {
    const book = take(open, [word('5')])
    const became = (given: Parameters<typeof record>[1]) =>
      ok(record(book, given, '6')).items.find(({ at }) => at === '5')?.became
    expect(became({ words: 'new', aside: '道谢' })).toBe('道谢')
    expect(became({ words: 'new', asks: [{ says: '二' }] })).toBe('R2')
    expect(standsOf(ok(record(book, { words: 'new', aside: '道谢' }, '6')), NOW).items).toEqual([])
    expect(refused(record(book, { words: 'new' }, '6'))).toEqual({ kind: 'nothing-said' })
    expect(refused(record(book, { words: 'new', next: [{ ask: 'R1', says: 'x' }] }, '6'))).toEqual({
      kind: 'nothing-said',
    })
    expect(refused(record(book, { words: 'new', asks: [] }, '6'))).toEqual({ kind: 'nothing-said' })
  })

  it('may change an ask once they have their outcome, which they keep; they are no ground for anything else', () => {
    const changes = [{ ask: 'R1', says: '只看，先不动手' }] as const
    const before = ok(record(take(open, [word('5')]), { words: 'new', aside: '好' }, '6'))
    const next = ok(record(before, { words: ['W1'], changes }, '7'))
    expect(next.asks[0]).toMatchObject({ says: '只看，先不动手', revision: 2 })
    expect(next.items).toEqual(before.items)
    const unsaid = `W${before.head.words + 1}` as const
    for (const given of [
      { words: [unsaid], changes },
      { words: ['W1'], aside: 'x' },
    ] as const)
      expect(refused(record({ ...before, items: [] }, given, '7'))).toMatchObject({
        kind: 'no-such-item',
      })
  })

  it('are not needed to keep what comes next', () => {
    const next = ok(record(open, { words: [], next: [{ ask: 'R1', says: '从 HT015 起' }] }, '6'))
    expect(next.asks[0]).toMatchObject({ next: '从 HT015 起', revision: 1, standing: OPEN })
  })

  it('names those without an outcome when it is given one there is not', () => {
    expect(refused(record(take(EMPTY, [word('1')]), { words: ['W4'], aside: 'x' }, '2'))).toEqual({
      kind: 'no-such-item',
      item: 'W4',
      have: ['W1'],
    })
  })

  it('that loosen or drop change nothing until the person lets them', () => {
    const next = said(
      met,
      { drops: ['R1'], changes: [{ ask: 'R1', says: '随便', looser: true }] },
      '5',
    )
    expect(next.asks[0]).toEqual(met.asks[0])
  })
})

describe('a file written after it was looked at', () => {
  it.each([
    ['by its path from the root', '/work/HT/台账.csv', saw()],
    ['by a shorter path', '台账.csv', saw()],
    [
      'by its name in how to look again',
      '/work/合计.txt',
      saw({ paths: [], again: 'cat 合计.txt' }),
    ],
  ])('opens the ask that rests on it, known %s', (_how, path, evidence) => {
    const book = ok(meet(open, [{ ask: 'R1', evidence }]))
    expect(standingOf(take(book, [change('7', path)]))).toEqual({
      kind: 'open',
      back: { by: 'others', why: `${path} was changed by others after you looked` },
    })
  })

  it('by the agent opens it too, and is no change to give an outcome to', () => {
    const next = take(met, [wrote('7', 'HT/台账.csv')])
    expect(standingOf(next)).toMatchObject({ kind: 'open', back: { by: 'self' } })
    expect(standsOf(next, NOW).items).toEqual([])
  })

  it('leaves alone what does not rest on it', () => {
    expect(take(met, [wrote('7', 'HT/别的.csv')]).asks).toEqual(met.asks)
    expect(take(asked, [change('7', 'HT/台账.csv')]).asks).toEqual(asked.asks)
  })
})

describe('in whose hands an ask is', () => {
  it('is one place for each, and a time that came gives it back to the agent', () => {
    const book = asking('一', '二', '三', '四', '五')
    const step = [
      (b: Book) => hand(b, 'R2', person()),
      (b: Book) => hand(b, 'R3', { for: 'time', until: '2026-12-31T09:00:00+08:00' }),
      (b: Book) => hand(b, 'R4', { for: 'time', until: '2027-01-02T09:00:00+08:00' }),
      (b: Book) => meet(b, [{ ask: 'R5', evidence: saw({ again: null }) }]),
    ].reduce((b, next) => ok(next(b)), book)
    const stands = standsOf(step, NOW)
    expect(stands.open.map(row => [row.id, row.with])).toEqual([
      ['R1', 'agent'],
      ['R2', 'person'],
      ['R3', 'agent'],
      ['R4', 'time'],
    ])
    expect([stands.met, stands.unchecked.map(row => row.id)]).toEqual([[], ['R5']])
  })
})
