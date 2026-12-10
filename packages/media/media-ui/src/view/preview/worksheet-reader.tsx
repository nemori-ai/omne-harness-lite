import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import {
  Input,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@omne-harness/ui-kit'
import { officeColumn, type WorksheetView } from '../../model/office-preview.ts'

import {
  moveCell,
  cellPage,
  type CellPosition,
  WORKSHEET_ROWS as ROWS,
  WORKSHEET_COLUMNS as COLUMNS,
} from '../../model/worksheet-navigation.ts'
const addressOf = (row: number, column: number) => `${officeColumn(column)}${row + 1}`

function Pages({
  label,
  count,
  size,
  page,
  change,
}: Readonly<{
  label: string
  count: number
  size: number
  page: number
  change: (page: number) => void
}>) {
  if (count <= size) return null
  return (
    <Select value={String(page)} onValueChange={value => change(Number(value))}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Array.from({ length: Math.ceil(count / size) }, (_, index) => (
          <SelectItem key={index} value={String(index)}>
            {label} {index * size + 1}–{Math.min(count, (index + 1) * size)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function WorksheetReader({
  sheets,
  chosen,
  select,
  rowPage,
  columnPage,
  setRowPage,
  setColumnPage,
  article,
  name,
}: Readonly<{
  sheets: readonly WorksheetView[]
  chosen: number
  select: (index: number) => void
  rowPage: number
  columnPage: number
  setRowPage: (page: number) => void
  setColumnPage: (page: number) => void
  article: RefObject<HTMLElement | null>
  name: string
}>) {
  const sheet = sheets[chosen]
  const [active, setActive] = useState({ row: 0, column: 0 })
  const focusPending = useRef(false)
  const grid = useRef<HTMLTableElement>(null)
  const rowStart = rowPage * ROWS,
    columnStart = columnPage * COLUMNS
  const rowCount = sheet?.rows.length ?? 0,
    columnCount = sheet?.columns ?? 0
  const visibleRows = Math.max(0, Math.min(ROWS, rowCount - rowStart))
  const visibleColumns = Math.max(0, Math.min(COLUMNS, columnCount - columnStart))
  const visible = {
    row: Math.max(rowStart, Math.min(active.row, rowStart + visibleRows - 1)),
    column: Math.max(columnStart, Math.min(active.column, columnStart + visibleColumns - 1)),
  }
  const address = addressOf(visible.row, visible.column)
  const detail = sheet?.cells?.[address]
  const value = detail?.value ?? sheet?.rows[visible.row]?.[visible.column] ?? ''
  const formula = detail?.formula
  useEffect(() => {
    setActive({ row: 0, column: 0 })
  }, [chosen])
  useEffect(() => {
    if (!focusPending.current) return
    focusPending.current = false
    grid.current?.querySelector<HTMLElement>(`[data-cell="${address}"]`)?.focus()
  }, [address, chosen])
  if (!sheet) return <p role="status">工作簿没有工作表。</p>
  function move(event: KeyboardEvent<HTMLTableElement>) {
    const next = moveCell(visible, event.key, event.ctrlKey || event.metaKey, rowCount, columnCount)
    if (!next) return
    event.preventDefault()
    focusPending.current = true
    setActive(next)
    const page = cellPage(next)
    setRowPage(page.row)
    setColumnPage(page.column)
  }
  const range =
    visibleRows && visibleColumns
      ? `${addressOf(rowStart, columnStart)}:${addressOf(rowStart + visibleRows - 1, columnStart + visibleColumns - 1)}`
      : '空表'
  return (
    <section className="omne-worksheet-reader" aria-label={`${sheet.name}只读工作表`}>
      <div className="omne-worksheet-formula">
        <Input aria-label="当前单元格地址" readOnly value={address} />
        <span aria-hidden="true" className="omne-worksheet-fx">
          fx
        </span>
        <Input
          aria-label="公式栏（只读）"
          readOnly
          value={formula === undefined ? value : `=${formula}`}
        />
      </div>
      <div className="omne-worksheet-range">
        <span>{formula === undefined ? '只读' : `公式 · 上次算出的值 ${value || '空'}`}</span>
        <span>当前范围 {range}</span>
        <Pages label="行范围" count={rowCount} size={ROWS} page={rowPage} change={setRowPage} />
        <Pages
          label="列范围"
          count={columnCount}
          size={COLUMNS}
          page={columnPage}
          change={setColumnPage}
        />
      </div>
      <div className="omne-worksheet-scroll">
        <div className="omne-worksheet-workbench">
          <div className="omne-worksheet-blank-grid" aria-hidden="true" />
          <article ref={article} aria-label={name} className="omne-worksheet-print">
            <p className="omne-worksheet-caption">
              工作表：{sheet.name}；当前范围：{range}。
            </p>
            <table
              ref={grid}
              role="grid"
              aria-label={sheet.name}
              aria-readonly="true"
              aria-rowcount={rowCount + 1}
              aria-colcount={columnCount + 1}
              onKeyDown={move}
            >
              <WorksheetCells
                sheet={sheet}
                rowStart={rowStart}
                columnStart={columnStart}
                visibleColumns={visibleColumns}
                visible={visible}
                setActive={setActive}
              />
            </table>
          </article>
        </div>
      </div>
      <nav className="omne-worksheet-tabs" aria-label="工作表" role="tablist">
        {sheets.map((item, index) => (
          <Button
            key={item.name}
            type="button"
            variant="ghost"
            role="tab"
            aria-selected={chosen === index}
            aria-current={chosen === index ? 'true' : undefined}
            onClick={() => {
              select(index)
              setRowPage(0)
              setColumnPage(0)
              setActive({ row: 0, column: 0 })
            }}
          >
            {item.name}
          </Button>
        ))}
      </nav>
    </section>
  )
}

function WorksheetCells({
  sheet,
  rowStart,
  columnStart,
  visibleColumns,
  visible,
  setActive,
}: Readonly<{
  sheet: WorksheetView
  rowStart: number
  columnStart: number
  visibleColumns: number
  visible: CellPosition
  setActive: (position: CellPosition) => void
}>) {
  return (
    <>
      <thead>
        <tr>
          <th aria-label="行号" />
          {Array.from({ length: visibleColumns }, (_, column) => (
            <th
              key={column}
              scope="col"
              data-active={columnStart + column === visible.column || undefined}
            >
              {officeColumn(columnStart + column)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sheet.rows.slice(rowStart, rowStart + ROWS).map((row, index) => (
          <tr key={rowStart + index}>
            <th scope="row" data-active={rowStart + index === visible.row || undefined}>
              {rowStart + index + 1}
            </th>
            {Array.from({ length: visibleColumns }, (_, column) => {
              const r = rowStart + index,
                c = columnStart + column,
                cell = addressOf(r, c)
              const selected = r === visible.row && c === visible.column
              return (
                <td
                  key={c}
                  role="gridcell"
                  data-control="gridcell"
                  data-cell={cell}
                  data-numeric={sheet.cells?.[cell]?.numeric || undefined}
                  aria-label={cell}
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={event => {
                    setActive({ row: r, column: c })
                    event.currentTarget.focus()
                  }}
                  onFocus={() => setActive({ row: r, column: c })}
                >
                  {row[c] ?? ''}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </>
  )
}
