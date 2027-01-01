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
