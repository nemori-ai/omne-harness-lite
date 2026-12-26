import fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  changedLines,
  isLineChanges,
  LINE_CHANGE_BOUNDS,
  lineChanges,
  linesOf,
} from '@omne-harness/line-changes'

const span = (start: number, count: number) => ({ start, count })
const numbered = (count: number, line = (index: number) => `${index}`) =>
  Array.from({ length: count }, (_, index) => `${line(index)}\n`).join('')

it('tells each place where lines gave way to others, and what they were and are', () => {
  expect(lineChanges('a\nb\nc\nd\n', 'a\nB\nB2\nc\n')).toEqual({
    places: [
      { before: span(1, 1), after: span(1, 2), text: { removed: ['b'], added: ['B', 'B2'] } },
      { before: span(3, 1), after: span(4, 0), text: { removed: ['d'], added: [] } },
    ],
    more: 0,
  })
})

it('tells of a file that is new, of one that is emptied, and of none that is the same', () => {
  expect(lineChanges('', 'a\nb').places).toEqual([
    { before: span(0, 0), after: span(0, 2), text: { removed: [], added: ['a', 'b'] } },
  ])
  expect(lineChanges('a\n', '').places).toEqual([
    { before: span(0, 1), after: span(0, 0), text: { removed: ['a'], added: [] } },
  ])
  expect(lineChanges('a\n', 'a\n')).toEqual({ places: [], more: 0 })
})

it('takes a last line that got its end for a changed one', () => {
  expect(lineChanges('a\nb', 'a\nb\n').places).toMatchObject([{ before: span(1, 1) }])
})

it('tells only the place once the lines are more than fit, and only how many past the most places', () => {
  const { textLines, places: most } = LINE_CHANGE_BOUNDS
  const before = numbered(2_000)
  const after = numbered(2_000, index => (index % 9 === 0 ? 'x' : `${index}`))
  const { places, more } = lineChanges(before, after)
  expect(places.filter(place => place.text !== null)).toHaveLength(textLines / 2)
  expect(places).toHaveLength(most)
  expect(places.at(-1)).toMatchObject({ before: span((most - 1) * 9, 1), text: null })
  expect(more).toBe(Math.ceil(2_000 / 9) - most)
})

it('cuts a long line, and never in the middle of a character', () => {
  const [place] = lineChanges('', `${'x'.repeat(LINE_CHANGE_BOUNDS.lineLength - 1)}𝟘𝟘`).places
  const [line] = place?.text?.added ?? []
  expect(line).toHaveLength(LINE_CHANGE_BOUNDS.lineLength + 1)
  expect(line?.isWellFormed()).toBe(true)
})

it('is done with two texts that have little in common before anyone waits for it', () => {
  const before = numbered(40_000, index => `old ${index % 7}`)
  const after = numbered(40_000, index => `new ${index % 5}`)
  expect(lineChanges(`same\n${before}`, `same\n${after}`)).toEqual({
    places: [{ before: span(1, 40_000), after: span(1, 40_000), text: null }],
    more: 0,
  })
})

/** So many lines, each by itself, changed in a text of 3000. */
const scattered = (count: number) =>
  numbered(3_000, index => (index % 5 === 0 && index < 5 * count ? 'x' : `${index}`))

it('tells each of the lines changed until they are too many to be found one by one', () => {
  const before = linesOf(numbered(3_000))
  expect(changedLines(before, linesOf(scattered(500)))).toHaveLength(500)
  expect(changedLines(before, linesOf(scattered(501)))).toEqual([
    { before: span(0, 2_501), after: span(0, 2_501) },
  ])
  const [old, now] = [numbered(40_000), numbered(40_000, index => (index % 81 ? `${index}` : 'x'))]
  expect(changedLines(linesOf(old), linesOf(now))).toHaveLength(494)
})

it('counts what it took to find them, the most when they were not found', () => {
  const spent = { steps: 0 }
  lineChanges('a\nb\n', 'a\nB\n', spent)
  expect(spent.steps).toBe(4)
  lineChanges(numbered(3_000), scattered(501), spent)
  expect(spent.steps).toBe(1_000_004)
})

const text = fc
  .array(fc.constantFrom('a', 'b', '', '}'), { maxLength: 12 })
  .chain(lines => fc.constantFrom(lines.join('\n'), `${lines.join('\n')}\n`))

it('makes the one text of the other when the places are put in, and is told by its shape', () => {
  fc.assert(
    fc.property(text, text, (before, after) => {
      const told = lineChanges(before, after)
      const lines = (from: string) => from.match(/[^\n]*\n|[^\n]+$/gu) ?? []
      const made = lines(before)
      for (const { before: at, after: to } of told.places.toReversed())
        made.splice(at.start, at.count, ...lines(after).slice(to.start, to.start + to.count))
      expect(made.join('')).toBe(after)
      expect(isLineChanges(JSON.parse(JSON.stringify(told)))).toBe(true)
    }),
  )
})

it('tells as few lines as they can be, and an equal line between any two places', () => {
  const longestCommon = (one: readonly string[], other: readonly string[]): number =>
    one
      .reduce<number[]>(
        (row, line) =>
          other.reduce<number[]>(
            (next, each, at) => [
              ...next,
              line === each ? (row[at] ?? 0) + 1 : Math.max(row[at + 1] ?? 0, next[at] ?? 0),
            ],
            [0],
          ),
        Array.from({ length: other.length + 1 }, () => 0),
      )
      .at(-1) ?? 0
  fc.assert(
    fc.property(text, text, (one, other) => {
      const [old, now] = [linesOf(one), linesOf(other)]
      const places = changedLines(old, now)
      const removed = places.reduce((sum, { before }) => sum + before.count, 0)
      expect(old.length - removed).toBe(longestCommon(old, now))
      for (const [index, { before, after }] of places.entries()) {
        const earlier = places[index - 1]
        if (earlier === undefined) continue
        const equal = before.start - earlier.before.start - earlier.before.count
        expect(equal).toBeGreaterThan(0)
        expect(after.start - earlier.after.start - earlier.after.count).toBe(equal)
      }
    }),
    { numRuns: 1000 },
  )
})

it.each([
  null,
  [],
  { places: [] },
  { places: [], more: -1 },
  { places: [], more: 0, extra: 1 },
  { places: [{ before: { start: 0, count: 1 }, after: { start: 0, count: 1 } }], more: 0 },
  {
    places: [
      {
        before: { start: 0, count: 1 },
        after: { start: 0, count: 1 },
        text: { removed: [1], added: [] },
      },
    ],
    more: 0,
  },
])('knows %j for no changes', value => {
  expect(isLineChanges(value)).toBe(false)
})

it('a line of any length is one line, and the lines put together are the text', () => {
  const long = ' '.repeat(16 * 1024 * 1024)
  expect(linesOf(`字\n${long}`).map(({ length }) => length)).toEqual([2, long.length])
  fc.assert(
    fc.property(fc.string({ unit: fc.constantFrom('a', '\n', '\r', '字') }), text => {
      const lines = linesOf(text)
      expect(lines.join('')).toBe(text)
      expect(lines.slice(0, -1).every(line => line.indexOf('\n') === line.length - 1)).toBe(true)
      expect(lines).not.toContain('')
    }),
  )
})
