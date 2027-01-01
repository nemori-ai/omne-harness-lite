import type { OfficeKind } from './package.ts'

export type Line = Readonly<{ at: string; text: string }>

export type Section = Readonly<{ at: string; lines: readonly Line[] }>

export type Unread = Readonly<{ what: string; count: number }>

export type Reading = Readonly<{
  kind: OfficeKind
  hasMacros: boolean
  isSigned: boolean
  /** Nothing is written in it but what it is made of: empty sheets, slides of pictures. */
  isSilent: boolean
  sections: readonly Section[]
  /** What the file holds and this does not tell. */
  unread: readonly Unread[]
}>

export type Page = Readonly<{
  lines: readonly Line[]
  left: readonly Readonly<{ at: string; lines: number }>[]
}>

const NAMES: Readonly<Record<OfficeKind, string>> = {
  word: 'Word document',
  excel: 'Excel workbook',
  powerpoint: 'PowerPoint presentation',
}

const HOW_TO_READ_ON =
  '[to read them, look through the file by its content, or take the file apart with code]'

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

const SECTION_LEAST = 200
const CUT = '…'

function sectionsWithin(needs: readonly number[], room: number): number {
  let used = 0
  const beyond = needs.findIndex(need => (used += Math.min(need, SECTION_LEAST)) > room)
  return beyond < 0 ? needs.length : Math.max(1, beyond)
}

function beginningOf(line: Line, room: number): Line | undefined {
  const most = room - line.at.length - 2 - CUT.length
  if (most <= 0) return undefined
  return { at: line.at, text: line.text.slice(0, most).replace(/[\uD800-\uDBFF]$/u, '') + CUT }
}

/** How many of these sizes, from the first, go into `room`. */
function countWithin(sizes: readonly number[], room: number): number {
  let used = 0
  const beyond = sizes.findIndex(size => (used += size) > room)
  return beyond < 0 ? sizes.length : beyond
}

/** As much of a reading as fits in `room` characters: the beginning of every section while there is room for them. A first line that is cut counts among those left. */
export function pageOf({ sections }: Pick<Reading, 'sections'>, room = Infinity): Page {
  const sizes = sections.map(({ lines }) => lines.map(line => written(line).length + 1))
  const needs = sizes.map(all => all.reduce((sum, size) => sum + size, 0))
  const total = needs.reduce((sum, need) => sum + need, 0)
  const told = total <= room ? sections.length : sectionsWithin(needs, room)
  const given = total <= room ? needs : shares(needs.slice(0, told), room)
  const lines: Line[] = []
  const left: { at: string; lines: number }[] = []
  sections.forEach((section, index) => {
    const most = given[index] ?? 0
    const taken = countWithin(sizes[index]!, most)
    for (const line of section.lines.slice(0, taken)) lines.push(line)
    const [first] = section.lines
    const cut = taken === 0 && first !== undefined ? beginningOf(first, most) : undefined
    if (cut !== undefined) lines.push(cut)
    const missing = section.lines.length - taken
    if (missing > 0) left.push({ at: section.at, lines: missing })
  })
  return { lines, left }
}

const LEFT_NAMED = 20
function leftText(left: Page['left']): readonly string[] {
  const more = (count: number) => `${String(count)} more line${count === 1 ? '' : 's'}`
  const named = left.slice(0, LEFT_NAMED).map(({ at, lines }) => {
    const where = at === '' ? 'the file' : at
    return `[${more(lines)} in ${where} ${lines === 1 ? 'is' : 'are'} not shown whole]`
  })
  const others = left.slice(LEFT_NAMED)
  if (others.length === 0) return named
  const lines = others.reduce((sum, each) => sum + each.lines, 0)
  return [...named, `[nor are ${more(lines)} in ${String(others.length)} parts after them]`]
}

export function readingText(reading: Reading, room = Infinity): string {
  const { lines, left } = pageOf(reading, room)
  const { kind, hasMacros, isSigned, unread } = reading
  const about = [
    NAMES[kind],
    ...(hasMacros ? ['with macros, which are not run'] : []),
    ...(isSigned ? ['digitally signed'] : []),
  ].join(', ')
  return [
    `${about}. Each line: the place, a tab, what stands there.`,
    ...lines.map(written),
    ...leftText(left),
    ...(left.length === 0 ? [] : [HOW_TO_READ_ON]),
    ...(unread.length === 0
      ? []
      : [`[not read: ${unread.map(({ what, count }) => `${what} ${String(count)}`).join(', ')}]`]),
  ].join('\n')
}

/** What a file says is longer than is told here: a small file can name one long text from every cell. */
export class TooMuchSaid extends Error {}

export function linesWithin(room: number) {
  let used = 0
  return (line: Line): Line => {
    used += line.at.length + line.text.length
    if (used > room) throw new TooMuchSaid(String(room))
    return line
  }
}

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
