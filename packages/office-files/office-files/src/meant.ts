import { rangeOf, type Range } from './edit-excel.ts'
import type { Thing, WorkbookFacts } from './facts.ts'
import { placeParts } from './excel-flow.ts'
import { COLUMNS, ROWS } from './references.ts'
import { columnNumber } from './table-rows.ts'

export const EVERYTHING = '全部内容'
/** These are lost without a word when a program does not know them: each has to be named to be changed. */
const IN_PLACE = new Set(['merged cells', 'link', 'allowed values', 'conditional format'])
const OF_THE_SHEET = new Set(['hidden rows', 'hidden columns', 'frozen panes', 'filter', 'sheet'])

export type Meant = Readonly<{
  cell(sheet: string, place: string): boolean
  sheet(name: string): boolean
  lines(sheet: string, range: Range): boolean
  thing(thing: Thing, isNew: boolean): boolean
}>

function spanOf(ref: string): Range | undefined {
  if (/^\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?$/u.test(ref)) return rangeOf(ref)
  const rows = /^(\d{1,7}):(\d{1,7})$/u.exec(ref)
  if (rows !== null) return [1, Number(rows[1]), COLUMNS, Number(rows[2])]
  const columns = /^([A-Z]{1,3}):([A-Z]{1,3})$/u.exec(ref)
  return columns === null
    ? undefined
    : [columnNumber(columns[1]!), 1, columnNumber(columns[2]!), ROWS]
}

export function meantBy(written: readonly string[]): Meant {
  const named = new Set(written)
  const isAll = named.has(EVERYTHING)
  const ranges = new Map<string, Range[]>()
  for (const each of written) {
    const mark = each.lastIndexOf('!')
    const ref = each.slice(mark + 1)
    const range = spanOf(ref)
    if (mark < 0 || range === undefined) continue
    const sheet = each.slice(0, mark)
    ranges.set(sheet, [...(ranges.get(sheet) ?? []), range])
  }
  const sheet = (name: string) => isAll || named.has(name)
  const covers = (name: string, [left, top, right, bottom]: Range) =>
    sheet(name) ||
    (ranges.get(name) ?? []).some(
      range => left >= range[0] && top >= range[1] && right <= range[2] && bottom <= range[3],
    )
  return {
    sheet,
    lines: (name, [left, top, right, bottom]) =>
      sheet(name) ||
      (ranges.get(name) ?? []).some(
        range => left <= range[2] && right >= range[0] && top <= range[3] && bottom >= range[1],
      ),
    cell(name, place) {
      const [column, row] = placeParts(place)
      return covers(name, [column, row, column, row])
    },
    thing({ at, what }, isNew) {
      if (what === 'macros') return false
      if (named.has(at) && at !== EVERYTHING) return true
      const mark = at.search(/!(?=[^!]*$)| › /u)
      const name = mark < 0 ? at : at.slice(0, mark)
      if (OF_THE_SHEET.has(what)) return sheet(name)
      const refs = at.slice(mark + 1).split(',')
      const isPlace =
        mark >= 0 && at[mark] === '!' && refs.every(ref => /^[A-Z]+\d+(?::[A-Z]+\d+)?$/u.test(ref))
      if (isPlace && (IN_PLACE.has(what) || isNew))
        return refs.every(ref => covers(name, rangeOf(ref)))
      return isNew && (isAll || sheet(name))
    },
  }
}

/** Whether a place written down is in one of the files. */
export function isKnown(written: string, ...both: readonly WorkbookFacts[]): boolean {
  if (written === EVERYTHING) return true
  return both.some(({ sheets, things }) => {
    if (things.some(({ at }) => at === written)) return true
    const mark = written.lastIndexOf('!')
    const isPlace = spanOf(written.slice(mark + 1)) !== undefined
    return mark > 0 && isPlace && sheets.some(({ name }) => name === written.slice(0, mark))
  })
}
