import { describe, expect, it } from 'vitest'
import {
  besideComposing,
  brokenIn,
  near,
  rowOf,
  summaryOf,
  type Aim,
  type Line,
  type Row,
  type Tried,
} from '../src/index.ts'

const tried = (more: Partial<Tried> = {}): Tried => ({
  at: 0,
  from: 100,
  to: 400,
  until: 500,
  covered: 0.5,
  before: { slider: 0.05, informed: {} },
  after: { slider: 0.6, informed: { slider: 1 } },
  seat: [],
  late: [],
  told: 0,
  keysLost: 0,
  keysAstray: 0,
  unanswered: false,
  napMs: { windows: 5 },
  void: undefined,
  ...more,
})
const slide: Aim = {
  want: 0.6,
  got: held => held['slider'],
  right: near(0.01),
  informs: 'slider',
}

describe('rowOf', () => {
  it('is right when the value is what was wanted and the application was told of it', () => {
    expect(rowOf(slide, tried())).toMatchObject({ right: true, valueOnly: false, void: undefined })
    const { informs: _informs, ...deaf } = slide
    expect(rowOf(deaf, tried())).not.toHaveProperty('valueOnly')
  })

  it.each([
    ['never', {}, {}],
    ['only before the try', { slider: 1 }, { slider: 1 }],
  ])('is not right when the value reads back but the application was told %s', (_, was, is) => {
    const one = tried({
      before: { slider: 0.05, informed: was },
      after: { slider: 0.6, informed: is },
    })
    expect(rowOf(slide, one)).toMatchObject({
      got: 0.6,
      right: false,
      valueOnly: true,
      void: undefined,
    })
  })

  it('says nothing when it was like that before the try, unless it is meant to stay so', () => {
    const aim: Aim = { want: false, got: held => held['minimized'] }
    const one = tried({ before: { minimized: false }, after: { minimized: false } })
    expect(rowOf(aim, one).void).toBe('it was like that before the try')
    expect(rowOf({ ...aim, stays: true }, one)).toMatchObject({ right: true, void: undefined })
  })

  it('keeps the first reason, and the words of what failed', () => {
    const slept = tried({ void: 'the witness slept', before: { slider: 0.6 } })
    expect(rowOf(slide, slept).void).toBe('the witness slept')
    const failed = tried({ after: { failed: 'no such part' } })
    expect(rowOf(slide, failed)).toMatchObject({
      got: { failed: 'no such part' },
      right: false,
      valueOnly: false,
    })
  })

  it('asks for what this very try was to come to', () => {
    const aim: Aim = { ...slide, want: (at: number) => [0.3, 0.6][at] }
    expect(rowOf(aim, tried({ at: 1 }))).toMatchObject({ want: 0.6, right: true })
  })
})

describe('brokenIn', () => {
  it.each([
    ['', 0],
    ['你好你好', 0],
    ['你好ni hao', 0],
    ["你好ni'h", 0],
    ['你好nih你好', 1],
    ['你好nihni', 1],
    ['ni你好hao你好x', 3],
  ])('%s has %i', (text, broken) => {
    expect(brokenIn(text)).toBe(broken)
  })
})

describe('besideComposing', () => {
  const row: Row = { at: 0, from: 100, until: 500, want: 'a', got: 'a', right: true }
  const typed = (t: number, text: string): Line => ({ t, kind: 'state', holds: { typed: text } })
  const source = (t: number, id: string): Line => ({ t, kind: 'input-source', id })
  const PINYIN = 'com.apple.inputmethod.SCIM.ITABC'
  const beside = (window: readonly Line[], witness: readonly Line[] = [source(0, PINYIN)]) =>
    besideComposing(row, { window, witness })

  it('is right beside a word that was composed whole meanwhile', () => {
    expect(beside([typed(50, '你好n'), typed(300, '你好你好ni')])).toMatchObject({
      right: true,
      person: { composed: 1, broken: 0 },
      void: undefined,
    })
  })

  it('is not right when a word of the person was broken off, though what was written is', () => {
    expect(beside([typed(50, '你好ni'), typed(300, '你好nih你好')])).toMatchObject({
      right: false,
      person: { composed: 1, broken: 1 },
      void: undefined,
    })
    expect(beside([typed(50, '你好ni'), typed(300, '你好nihni')])).toMatchObject({
      right: false,
      person: { composed: 0, broken: 1 },
    })
  })

  it('does not hold a word that was broken in an earlier try against this one', () => {
    expect(beside([typed(50, 'ni你好'), typed(300, 'ni你好你好')])).toMatchObject({
      right: true,
      person: { broken: 0 },
    })
  })

  it('says nothing when no word was composed in this very try, however many were before', () => {
    expect(beside([typed(50, '你好你好你好')]).void).toBe('the person composed no word meanwhile')
  })

  it('says nothing when the person had another input source for any part of it', () => {
    const words = [typed(50, '你好'), typed(300, '你好你好')]
    const abc = 'com.apple.keylayout.ABC'
    expect(beside(words, [source(0, PINYIN), source(200, abc)]).void).toContain(abc)
    expect(beside(words, [source(0, abc), source(50, PINYIN)]).void).toBeUndefined()
    expect(beside(words, []).void).toContain('never told')
  })
})

describe('summaryOf', () => {
  const row = (more: Partial<Row> = {}): Row => ({
    ...rowOf(slide, tried()),
    ...more,
  })

  it('counts a seat touched late, a value nobody was told of, and a keyboard nobody would speak of', () => {
    const rows = [
      row(),
      row({ seat: ['front: x'] }),
      row({ late: ['after it, front: x'], right: false, valueOnly: true }),
      row({ void: 'the system would not say', unanswered: true, seat: ['front: x'] }),
    ]
    expect(summaryOf('one', rows, 8)).toMatchObject({
      counted: '3/8',
      right: 2,
      valueOnly: 1,
      seatTouched: 2,
      onlyLate: 1,
      unanswered: 1,
      void: 'the system would not say',
    })
  })

  it('leaves out what was not looked at, and counts the broken words of the person', () => {
    const bare: Row = { at: 0, want: 1, got: 1, right: true }
    expect(summaryOf('one', [bare], 1)).not.toHaveProperty('seatTouched')
    const person = (broken: number) => ({ ...bare, person: { composed: 1, broken } })
    expect(summaryOf('one', [person(0), person(2)], 2)).toMatchObject({ person: { broken: 2 } })
  })
})
