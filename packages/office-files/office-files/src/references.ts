import { columnLetters, columnNumber } from './table-rows.ts'

const COLUMNS = 16_384
const ROWS = 1_048_576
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
