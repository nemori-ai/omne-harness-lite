import { columnLetters, columnNumber } from './table-rows.ts'

export const COLUMNS = 16_384
export const ROWS = 1_048_576
/** Quoted words, quoted sheets and what stands in brackets say nothing of cells; then a cell, whole columns, whole rows. */
const PIECES =
  /"(?:[^"]|"")*"|'(?:[^']|'')*'|\[[^\]]*\]|(?<![\w.$\\\u0080-\uffff])(?:(\$?)([A-Z]{1,3})(\$?)(\d{1,7})(?![\w(.!\u0080-\uffff])|(\$?)([A-Z]{1,3}):(\$?)([A-Z]{1,3})(?![\w(.!\u0080-\uffff])|(\$?)(\d{1,7}):(\$?)(\d{1,7})(?![\w(.!\u0080-\uffff]))/gu

const GONE = '#REF!'

/** A formula as it reads in another cell it is filled over: what is not held by a `$` moves along. */
export function shifted(formula: string, rows: number, columns: number): string {
  const column = (hold: string, letters: string) => {
    const at = columnNumber(letters) + (hold === '' ? columns : 0)
    return at < 1 || at > COLUMNS ? undefined : hold + columnLetters(at)
  }
  const row = (hold: string, digits: string) => {
    const at = Number(digits) + (hold === '' ? rows : 0)
    return at < 1 || at > ROWS ? undefined : hold + String(at)
  }
  const both = (one: string | undefined, sign: string, other: string | undefined) =>
    one === undefined || other === undefined ? GONE : one + sign + other
  return formula.replace(PIECES, (whole: string, ...found: (string | undefined)[]) => {
    const [holdC, c, holdR, r, holdC1, c1, holdC2, c2, holdR1, r1, holdR2, r2] = found
    if (c !== undefined) {
      if (columnNumber(c) > COLUMNS) return whole
      return both(column(holdC!, c), '', row(holdR!, r!))
    }
    if (c1 !== undefined) return both(column(holdC1!, c1), ':', column(holdC2!, c2!))
    if (r1 !== undefined) return both(row(holdR1!, r1), ':', row(holdR2!, r2!))
    return whole
  })
}

/** What a formula takes its numbers from: cells of a sheet, a name, or what only a calculation can tell. */
export type Taken = Readonly<{
  cells: readonly Readonly<{
    sheet: string | undefined
    range: readonly [number, number, number, number]
  }>[]
  names: readonly string[]
  isOpen: boolean
}>
const OPEN = /\b(?:INDIRECT|OFFSET|NOW|TODAY|RAND|RANDBETWEEN|RANDARRAY|CELL|INFO)\(/iu
const TAKEN =
  /"(?:[^"]|"")*"|(?:('(?:[^']|'')+'|[\w.\u0080-\uffff]+)!)?(?:\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?|\$?([A-Z]{1,3}):\$?([A-Z]{1,3})|\$?(\d{1,7}):\$?(\d{1,7}))(?![\w(.!\u0080-\uffff])|[A-Za-z_\\\u0080-\uffff][\w.\u0080-\uffff]*(?![\w(.!\u0080-\uffff])/gu

export function takenBy(formula: string): Taken {
  const cells: { sheet: string | undefined; range: [number, number, number, number] }[] = []
  const names: string[] = []
  for (const [whole, quoted, c1, r1, c2, r2, left, right, top, bottom] of formula.matchAll(TAKEN)) {
    if (whole.startsWith('"')) continue
    const sheet = quoted?.startsWith("'") ? quoted.slice(1, -1).replaceAll("''", "'") : quoted
    const add = (...[a, b, c, d]: [number, number, number, number]) =>
      cells.push({ sheet, range: [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)] })
    if (c1 !== undefined)
      add(columnNumber(c1), Number(r1), columnNumber(c2 ?? c1), Number(r2 ?? r1))
    else if (left !== undefined) add(columnNumber(left), 1, columnNumber(right!), ROWS)
    else if (top !== undefined) add(1, Number(top), COLUMNS, Number(bottom))
    else names.push(whole)
  }
  return { cells, names, isOpen: OPEN.test(formula) }
}

/** A formula without which cells it takes from: the same before and after they move. */
export const skeletonOf = (formula: string): string =>
  formula.replace(TAKEN, (whole, sheet?: string, cell?: string) =>
    whole.startsWith('"') ||
    (sheet === undefined && cell === undefined && !/^\$?(?:[A-Z]{1,3}:|\d)/u.test(whole))
      ? whole
      : '#',
  )

type Ends = Readonly<{
  to(at: number): number | undefined
  from(at: number): number
  until(at: number): number
}>

/** A formula after the cells it takes from moved with their sheets. */
export function relocated(
  formula: string,
  own: string,
  all: ReadonlyMap<string, Readonly<{ rows: Ends; columns: Ends }>>,
): string {
  return formula.replace(
    TAKEN,
    (
      whole: string,
      quoted?: string,
      c1?: string,
      r1?: string,
      c2?: string,
      r2?: string,
      left?: string,
      right?: string,
      top?: string,
      bottom?: string,
    ) => {
      if (whole.startsWith('"')) return whole
      const named = quoted?.startsWith("'") ? quoted.slice(1, -1).replaceAll("''", "'") : quoted
      const moves = all.get(named ?? own)
      if (moves === undefined || (c1 ?? left ?? top) === undefined) return whole
      const before = quoted === undefined ? '' : `${quoted}!`
      const holds = whole
        .slice(before.length)
        .split(':')
        .map(end => [end.startsWith('$') ? '$' : '', /[A-Z]\$/u.test(end) ? '$' : ''])
      const { rows, columns } = moves
      const column = (end: number, at: number | undefined) =>
        at === undefined ? GONE : holds[end]![0]! + columnLetters(at)
      const row = (end: number, side: number, at: number | undefined) =>
        at === undefined ? GONE : holds[end]![side]! + String(at)
      const joined = (one: string, other: string) =>
        one.includes(GONE) || other.includes(GONE) ? before + GONE : `${before}${one}:${other}`
      const ends = (line: Ends, from: number, until: number): readonly [number?, number?] => {
        const [a, b] = [line.from(from), line.until(until)]
        return a > b ? [] : [a, b]
      }
      if (c1 !== undefined && c2 === undefined) {
        const [c, r] = [column(0, columns.to(columnNumber(c1))), row(0, 1, rows.to(Number(r1)))]
        return before + (c === GONE || r === GONE ? GONE : c + r)
      }
      if (c1 !== undefined) {
        const [a, b] = ends(columns, columnNumber(c1), columnNumber(c2!))
        const [t, u] = ends(rows, Number(r1), Number(r2))
        return joined(column(0, a) + row(0, 1, t), column(1, b) + row(1, 1, u))
      }
      if (left !== undefined) {
        const [a, b] = ends(columns, columnNumber(left), columnNumber(right!))
        return joined(column(0, a), column(1, b))
      }
      const [t, u] = ends(rows, Number(top), Number(bottom))
      return joined(row(0, 0, t), row(1, 0, u))
    },
  )
}
