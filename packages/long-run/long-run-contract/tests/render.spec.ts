import { describe, expect, it } from 'vitest'
import {
  ASKED_BYTES,
  askedBlock,
  endingText,
  meet,
  OPEN_BYTES,
  openBlock,
  standsOf,
  stuckText,
  take,
} from '@omne-harness/long-run-contract'
import { asking, change, EMPTY, NOW, ok, saw, word, wrote } from './fixtures.ts'

const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value))
const many = (count: number) =>
  asking(...Array.from({ length: count }, (_, no) => `第 ${String(no)} 条，${'长'.repeat(400)}`))

describe('what stays in front of the model', () => {
  it.each([1, 30, 300])(
    'is no longer than its bytes with %i asks, and says how many are left out',
    count => {
      const book = take(
        many(count),
        Array.from({ length: count }, (_, no) => word(`w${String(no)}`)),
      )
      const quotes = Object.fromEntries(
        book.items.map(item => [`W${String(item.no)}`, '话'.repeat(500)]),
      )
      const [asked, open] = [askedBlock(book, NOW), openBlock(book, quotes, NOW)]
      expect(size(asked)).toBeLessThanOrEqual(ASKED_BYTES)
      expect(size(open)).toBeLessThanOrEqual(OPEN_BYTES)
      expect(asked.asks.length + asked.more).toBe(count)
      expect(open.words.length + open.more).toBe(count)
    },
  )

  it('says what to do with words that have no outcome: write the asks down first where there are none, and nothing where all have one', () => {
    const doOf = (book: Parameters<typeof openBlock>[0]) => openBlock(book, {}, NOW).do
    const first = take(EMPTY, [word('1')])
    const told = doOf(first)
    expect(told).toContain('not written down yet')
    const call = JSON.parse(told?.slice(told.indexOf('{'), told.lastIndexOf('}') + 1) ?? '')
    expect(call).toMatchObject({ command: 'record', params: { words: 'new' } })
    expect(doOf(take(asking('录进台账'), [word('5')]))).toContain('Say what these words became')
    expect(doOf(asking('录进台账'))).toBeUndefined()
    expect(endingText(standsOf(first, NOW), {})).toContain('Do this first')
    expect(endingText(standsOf(asking('录进台账'), NOW), {})).not.toContain('(W, C)')
  })

  it('says what a file others changed calls for, by the name of the file, and beside it what the words do', () => {
    const doOf = (book: Parameters<typeof openBlock>[0]) => openBlock(book, {}, NOW).do ?? ''
    const changed = take(asking('录进台账'), [
      change('5', '/w/HT/名录.csv'),
      change('6', '/w/名录.csv'),
    ])
    const told = doOf(changed)
    expect(told).not.toContain('these words')
    expect(JSON.parse(told.slice(told.indexOf('{'), told.lastIndexOf('}') + 1))).toMatchObject({
      command: 'record',
      params: {
        words: 'new',
        asks: ['all that was made so far from 名录.csv agrees with it as it is now'],
      },
    })
    const both = doOf(take(changed, [word('7')]))
    expect(both).toMatch(/^Say what these words became.* What you made from 名录\.csv before/u)
    expect(doOf(take(asking('录进台账'), [word('5')]))).not.toContain('What you made from')
    const two = take(asking('录进台账'), [change('5', 'a.csv'), change('6', 'b.csv')])
    expect(doOf(two)).toContain('What you made from a.csv, b.csv before')
  })

  it('tells of what the agent wrote itself only when it is about to stop', () => {
    const met = ok(meet(asking('录进台账'), [{ ask: 'R1', evidence: saw() }]))
    const own = take(met, [wrote('5', 'HT/台账.csv')])
    expect(askedBlock(own, NOW).asks).toEqual([])
    expect(openBlock(own, {}, NOW)).toMatchObject({ yours: 0, again: [] })
    expect(endingText(standsOf(own, NOW), {})).toContain(
      'R1 录进台账\n      HT/台账.csv was written after you looked',
    )
    const others = take(met, [change('5', 'HT/台账.csv')])
    expect(openBlock(others, {}, NOW)).toMatchObject({
      yours: 1,
      changes: [expect.stringContaining('C1 HT/台账.csv changed by others')],
      again: ['R1 open again: HT/台账.csv was changed by others after you looked'],
    })
  })

  it('names each thing before stopping, by number, and says a word that cannot be read cannot', () => {
    const book = take(asking('录进台账'), [word('5')])
    const text = endingText(standsOf(book, NOW), {})
    expect(text.split('\n').slice(1, 3)).toEqual(['  W2 (cannot be read now)', '  R1 录进台账'])
    expect(endingText(standsOf(many(300), NOW), {})).toMatch(
      /and \d+ more: LongRun show lists them/u,
    )
  })
})

it('tells the person how many are left, in their own words, and not more than fit a notice', () => {
  const book = take(asking('录进台账'), [word('5'), change('6', '名录.csv')])
  expect(stuckText(standsOf(book, NOW), { W2: '顺便看看第一组' })).toBe(
    [
      '停了，还差 3 条：',
      '- 录进台账',
      '- 你说的「顺便看看第一组」还没有交代',
      '- 名录.csv 变了，还没说怎么处置',
    ].join('\n'),
  )
  expect(
    stuckText(standsOf(many(20), NOW), {})
      .split('\n')
      .at(-1),
  ).toBe('- 另有 12 条')
  expect(standsOf(EMPTY, NOW).open).toEqual([])
})
