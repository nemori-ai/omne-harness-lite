import type { OfficeKind } from './package.ts'

/** One line of what a file says, and the place it stands at. */
export type Line = Readonly<{ at: string; text: string }>

/** One sheet, one heading and what is under it, or one slide. */
export type Section = Readonly<{ at: string; lines: readonly Line[] }>

export type Unread = Readonly<{ what: string; count: number }>

/** All that a file says. */
export type Reading = Readonly<{
  kind: OfficeKind
  hasMacros: boolean
  sections: readonly Section[]
  /** What the file holds and this does not tell. */
  unread: readonly Unread[]
}>

/** The lines there is room for, and how many of each section are left out. */
export type Page = Readonly<{
  lines: readonly Line[]
  left: readonly Readonly<{ at: string; lines: number }>[]
}>

const NAMES: Readonly<Record<OfficeKind, string>> = {
  word: 'Word document',
  excel: 'Excel workbook',
  powerpoint: 'PowerPoint presentation',
}

export const written = ({ at, text }: Line): string => (at === '' ? text : `${at}\t${text}`)

/** How many characters each section gets: the short ones all they need, the long ones equal parts of the rest. */
function shares(needs: readonly number[], room: number): readonly number[] {
  const order = needs.map((need, index) => ({ need, index })).sort((a, b) => a.need - b.need)
  const given = needs.map(() => 0)
  let rest = room
  order.forEach(({ need, index }, done) => {
    const share = Math.min(need, Math.floor(rest / (order.length - done)))
    given[index] = share
    rest -= share
  })
  return given
}

/** As much of a reading as fits in `room` characters: the beginning of every section, its first line always. */
export function pageOf({ sections }: Pick<Reading, 'sections'>, room = Infinity): Page {
  const sizes = sections.map(({ lines }) => lines.map(line => written(line).length + 1))
  const needs = sizes.map(all => all.reduce((sum, size) => sum + size, 0))
  const given = room === Infinity ? needs : shares(needs, room)
  const lines: Line[] = []
  const left: { at: string; lines: number }[] = []
  sections.forEach((section, index) => {
    let used = 0
    let taken = 0
    for (const size of sizes[index]!) {
      if (taken > 0 && used + size > given[index]!) break
      used += size
      taken += 1
    }
    for (const line of section.lines.slice(0, taken)) lines.push(line)
    const missing = section.lines.length - taken
    if (missing > 0) left.push({ at: section.at, lines: missing })
  })
  return { lines, left }
}

/** What a file says as one text, with what is not in it named at its end. */
export function readingText(reading: Reading, room = Infinity): string {
  const { lines, left } = pageOf(reading, room)
  return [
    `${NAMES[reading.kind]}${reading.hasMacros ? ', with macros, which are not run' : ''}. Each line: the place, a tab, what stands there.`,
    ...lines.map(written),
    ...left.map(
      ({ at, lines: count }) =>
        `[${String(count)} more lines in ${at === '' ? 'the file' : at} are not shown]`,
    ),
    ...(reading.unread.length === 0
      ? []
      : [
          `[not read: ${reading.unread.map(({ what, count }) => `${what} ${String(count)}`).join(', ')}]`,
        ]),
  ].join('\n')
}

/** What a file says is longer than is told here: a small file can name one long text from every cell. */
export class TooMuchSaid extends Error {}

/** Keeps the lines of a file, as many characters of them as there is room for in all. */
export function linesWithin(room: number) {
  let used = 0
  return (line: Line): Line => {
    used += line.at.length + line.text.length
    if (used > room) throw new TooMuchSaid(String(room))
    return line
  }
}

/** Counts what was met and not read. */
export function unreadCounts() {
  const counts = new Map<string, number>()
  return {
    add: (what: string, count = 1): void =>
      void (count > 0 && counts.set(what, (counts.get(what) ?? 0) + count)),
    all: (): readonly Unread[] => [...counts].map(([what, count]) => ({ what, count })),
  }
}

/** One line of a text: breaks and runs of blanks become one blank. */
export const oneLine = (text: string): string => text.replace(/\s+/gu, ' ').trim()

export function columnNumber(letters: string): number {
  let number = 0
  for (const letter of letters) number = number * 26 + letter.charCodeAt(0) - 64
  return number
}

export function columnLetters(number: number): string {
  let letters = ''
  for (let rest = number; rest > 0; rest = Math.floor((rest - 1) / 26))
    letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters
  return letters
}

const GAP_SHOWN = 3

/** One row of a table as one line, from its first cell that holds something to its last. A wide gap names the column after it. */
export function rowLine(
  table: string,
  row: number,
  cells: readonly Readonly<{ column: number; text: string }>[],
): Line | undefined {
  const [first] = cells
  const last = cells.at(-1)
  if (first === undefined || last === undefined) return undefined
  const values: string[] = []
  let next = first.column
  for (const { column, text } of cells) {
    if (column - next > GAP_SHOWN) values.push(`(${columnLetters(column)})`)
    else for (; next < column; next += 1) values.push('')
    values.push(text)
    next = column + 1
  }
  const at = (column: number) => `${columnLetters(column)}${String(row)}`
  const range = first === last ? at(first.column) : `${at(first.column)}:${at(last.column)}`
  return { at: `${table}!${range}`, text: values.join(' | ') }
}
