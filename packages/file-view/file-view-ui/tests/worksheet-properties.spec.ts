// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { utils, write } from 'xlsx'
import {
  boundedCell,
  cellPage,
  moveCell,
  WORKSHEET_ROWS,
  WORKSHEET_COLUMNS,
} from '../src/model/worksheet-navigation.ts'
import { officeColumn, readOffice } from '../src/model/office-preview.ts'
const SEED = 0x51e37a1
function generator(seed: number) {
  let value = seed >>> 0
  return (limit: number) => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0
    return value % limit
  }
}
it(`seed ${SEED}: 1000 generated grids and 100000 key moves stay inside their true cells and 50×20 window`, () => {
  const random = generator(SEED)
  const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter']
  for (let trial = 0; trial < 1000; trial += 1) {
    const rows = random(10001),
      columns = random(257)
    let cell = boundedCell({ row: random(20000) - 10000, column: random(512) - 256 }, rows, columns)
    expect(boundedCell(cell, rows, columns)).toEqual(cell)
    expect(moveCell(cell, 'Home', true, rows, columns)).toEqual({ row: 0, column: 0 })
    expect(moveCell(cell, 'End', true, rows, columns)).toEqual({
      row: Math.max(0, rows - 1),
      column: Math.max(0, columns - 1),
    })
    if (columns > 1 && cell.column < columns - 1) {
      const right = moveCell(cell, 'ArrowRight', false, rows, columns)!
      expect(right.column).toBe(cell.column + 1)
      expect(moveCell(right, 'ArrowLeft', false, rows, columns)).toEqual(cell)
    }
    if (rows > 1 && cell.row < rows - 1) {
      const down = moveCell(cell, 'ArrowDown', false, rows, columns)!
      expect(down.row).toBe(cell.row + 1)
      expect(moveCell(down, 'ArrowUp', false, rows, columns)).toEqual(cell)
    }
    for (let step = 0; step < 100; step += 1) {
      cell = moveCell(cell, keys[random(keys.length)]!, random(2) === 1, rows, columns)!
      expect(cell.row).toBeGreaterThanOrEqual(0)
      expect(cell.column).toBeGreaterThanOrEqual(0)
      expect(cell.row).toBeLessThan(Math.max(1, rows))
      expect(cell.column).toBeLessThan(Math.max(1, columns))
      const page = cellPage(cell)
      expect(cell.row - page.row * WORKSHEET_ROWS).toBeLessThan(WORKSHEET_ROWS)
      expect(cell.column - page.column * WORKSHEET_COLUMNS).toBeLessThan(WORKSHEET_COLUMNS)
      const encoded = officeColumn(cell.column)
      const decoded =
        [...encoded].reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0) - 1
      expect(decoded).toBe(cell.column)
    }
  }
})
it(`seed ${SEED}: 32 real workbooks preserve formula text and deliberately different cached values`, async () => {
  const random = generator(SEED)
  for (let trial = 0; trial < 32; trial += 1) {
    const cached = random(100000) + 100,
      formula = `${random(10)}+${random(10)}`
    const book = utils.book_new()
    utils.book_append_sheet(
      book,
      { A1: { t: 'n', f: formula, v: cached }, '!ref': 'A1:A1' },
      'Generated',
    )
    const bytes = new Uint8Array(write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)
    const view = await readOffice(
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    expect(view.kind).toBe('sheets')
    if (view.kind !== 'sheets') throw new Error(`seed=${SEED} trial=${trial}`)
    expect(view.sheets[0]?.cells?.A1).toEqual({ value: String(cached), formula, numeric: true })
    expect(view.sheets[0]?.rows[0]?.[0]).toBe(String(cached))
  }
})
