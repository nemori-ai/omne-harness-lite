export const WORKSHEET_ROWS = 50
export const WORKSHEET_COLUMNS = 20
export type CellPosition = Readonly<{ row: number; column: number }>
export function boundedCell(cell: CellPosition, rows: number, columns: number): CellPosition {
  return {
    row: Math.max(0, Math.min(Math.max(0, rows - 1), cell.row)),
    column: Math.max(0, Math.min(Math.max(0, columns - 1), cell.column)),
  }
}
export function moveCell(
  cell: CellPosition,
  key: string,
  edge: boolean,
  rows: number,
  columns: number,
): CellPosition | undefined {
  let { row, column } = cell
  switch (key) {
    case 'ArrowUp':
      row -= 1
      break
    case 'ArrowDown':
    case 'Enter':
      row += 1
      break
    case 'ArrowLeft':
      column -= 1
      break
    case 'ArrowRight':
      column += 1
      break
    case 'Home':
      column = 0
      if (edge) row = 0
      break
    case 'End':
      column = columns - 1
      if (edge) row = rows - 1
      break
    default:
      return undefined
  }
  return boundedCell({ row, column }, rows, columns)
}
export function cellPage(cell: CellPosition) {
  return {
    row: Math.floor(cell.row / WORKSHEET_ROWS),
    column: Math.floor(cell.column / WORKSHEET_COLUMNS),
  }
}
