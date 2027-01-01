import type { Line } from './reading.ts'

const COLUMNS_MOST = 16_384

export function columnNumber(letters: string): number {
  let number = 0
  for (const letter of letters) number = number * 26 + letter.charCodeAt(0) - 64
  return number
}

export function columnLetters(number: number): string {
  let letters = ''
  for (let rest = Math.min(number, COLUMNS_MOST); rest > 0; rest = Math.floor((rest - 1) / 26))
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
