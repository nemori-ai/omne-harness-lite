// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useRef, useState } from 'react'
import { WorksheetReader } from '../src/view/preview/worksheet-reader.tsx'
import type { WorksheetView } from '../src/model/office-preview.ts'

afterEach(cleanup)
const sheets: WorksheetView[] = [
  {
    name: 'Budget',
    columns: 21,
    rows: Array.from({ length: 51 }, (_, row) =>
      Array.from({ length: 21 }, (_, column) => `${row}:${column}`),
    ),
    cells: { B1: { value: '99', formula: 'SUM(C1:D1)', numeric: true } },
  },
  { name: 'Totals', columns: 1, rows: [['100']] },
]
function Harness() {
  const [chosen, select] = useState(0),
    [row, setRow] = useState(0),
    [column, setColumn] = useState(0)
  const article = useRef<HTMLElement>(null)
  return (
    <WorksheetReader
      sheets={sheets}
      chosen={chosen}
      select={select}
      rowPage={row}
      columnPage={column}
      setRowPage={setRow}
      setColumnPage={setColumn}
      article={article}
      name="book.xlsx"
    />
  )
}
it('selects real cells, exposes original formulas and cached values, and moves across page boundaries', () => {
  render(<Harness />)
  fireEvent.click(screen.getByRole('gridcell', { name: 'B1' }))
  expect((screen.getByRole('textbox', { name: '当前单元格地址' }) as HTMLInputElement).value).toBe(
    'B1',
  )
  expect((screen.getByRole('textbox', { name: '公式栏（只读）' }) as HTMLInputElement).value).toBe(
    '=SUM(C1:D1)',
  )
  expect(screen.getByText('公式 · 上次算出的值 99')).toBeTruthy()
  const first = screen.getByRole('gridcell', { name: 'B1' })
  fireEvent.keyDown(first, { key: 'End', ctrlKey: true })
  expect(screen.getByRole('gridcell', { name: 'U51' }).getAttribute('aria-selected')).toBe('true')
  expect(document.activeElement).toBe(screen.getByRole('gridcell', { name: 'U51' }))
  expect(document.querySelectorAll('td').length).toBe(1)
  fireEvent.keyDown(document.activeElement!, { key: 'Home', ctrlKey: true })
  expect(screen.getByRole('gridcell', { name: 'A1' }).getAttribute('aria-selected')).toBe('true')
  expect(document.querySelectorAll('td').length).toBe(1000)
})
it('keeps sheet tabs and formula controls outside the printable article', () => {
  render(<Harness />)
  fireEvent.click(screen.getByRole('tab', { name: 'Totals' }))
  expect(screen.getByRole('tab', { name: 'Totals' }).getAttribute('aria-selected')).toBe('true')
  expect((screen.getByRole('textbox', { name: '公式栏（只读）' }) as HTMLInputElement).value).toBe(
    '100',
  )
  const article = screen.getByRole('article', { name: 'book.xlsx' })
  expect(article.textContent).toContain('100')
  expect(article.querySelector('input,button,nav,select')).toBeNull()
  const blank = document.querySelector('.omne-worksheet-blank-grid')
  expect(blank?.getAttribute('aria-hidden')).toBe('true')
  expect(article.contains(blank)).toBe(false)
  expect(blank?.querySelector('td,[role=gridcell]')).toBeNull()
  expect(screen.getAllByRole('gridcell')).toHaveLength(1)
})
