import { describe, expect, it } from 'vitest'
import {
  endingText,
  OPEN_BYTES,
  openBlock,
  record,
  standsOf,
  take,
  takeOlder,
  wordsText,
  type Book,
  type Recording,
} from '@omne-harness/long-run-contract'
import { change, EMPTY, NOW, ok, word } from './fixtures.ts'

const spoken = (count: number) => Array.from({ length: count }, (_, no) => word(String(no + 1)))
const opened = (count: number) => takeOlder(EMPTY, spoken(count))
const write = (book: Book, words: Recording['words']) =>
  ok(record(book, { words, aside: '记过了' }, '9'))
const left = (book: Book) => standsOf(book, NOW).items.map(({ id }) => id)
const doOf = (book: Book) => openBlock(book, {}, NOW).do ?? ''

describe('what was said well before the book was opened', () => {
  it('has no outcome until it is named, whatever becomes of what is new', () => {
    const book = take(opened(4), [word('5')])
    const wrote = write(book, 'new')
    expect(left(wrote)).toEqual(['W1', 'W2', 'W3'])
    expect(left(write(wrote, ['W1', 'W3']))).toEqual(['W2'])
  })

  it('is nothing where one word was said: the last one is what the agent is on', () => {
    expect(left(write(opened(1), 'new'))).toEqual([])
    expect(openBlock(opened(1), {}, NOW)).toEqual(openBlock(take(EMPTY, spoken(1)), {}, NOW))
    expect(left(write(takeOlder(EMPTY, [change('1', 'a.csv')]), 'new'))).toEqual([])
  })

  it('is told of by number, with the way to read it, and does not crowd out what is new', () => {
    const book = opened(300)
    const told = openBlock(book, { W1: '旧话', W300: '最后一句' }, NOW)
    expect(told.words).toEqual(['W300 最后一句'])
    expect(told.do).toMatch(/^W1 to W299, said before this book was opened/u)
    expect(JSON.parse(/\{.*?\}\}/u.exec(told.do ?? '')?.[0] ?? '')).toMatchObject({
      command: 'show',
      params: { words: ['W1', '…'] },
    })
    expect(told.do).toContain('What they want is not written down yet')
    expect(Buffer.byteLength(JSON.stringify(told))).toBeLessThanOrEqual(OPEN_BYTES)
    expect(doOf(write(book, 'new'))).toContain('W1 to W299')
    expect(doOf(write(opened(2), ['W1', 'W2']))).toBe('')
  })

  it('is asked about in one line before the work ends', () => {
    const text = endingText(standsOf(write(opened(3), 'new'), NOW), {})
    expect(text.split('\n')[1]).toMatch(/^ {2}W1 to W2, said before/u)
    expect(text).not.toContain('(W, C)')
  })
})

describe('words in full', () => {
  it('are as they were said; those that do not fit are named, and so are those that are over', () => {
    const book = write(opened(6), ['W6'])
    const long = `开头\n${'长'.repeat(3_000)}末尾`
    const quotes = { W1: long, W2: long, W3: '短' }
    const text = wordsText(book, quotes, ['W1', 'W2', 'W3', 'W4', 'W6'])
    expect(text).toContain(`W1: ${long}`)
    expect(text).toContain('Not shown yet: W2, W3, W4. Ask for them next.')
    expect(text).toContain('Has an outcome, or is not in the book: W6.')
    expect(wordsText(book, quotes, ['W3', 'W4'])).toBe('W3: 短\n\nW4: (cannot be read now)')
  })

  it('say how much of one is left out, and one is always shown', () => {
    const text = wordsText(opened(2), { W1: '长'.repeat(9_000) }, ['W1'])
    expect(text).toContain('(5100 more characters are left out)')
    expect(text).not.toContain('Not shown yet')
  })
})
