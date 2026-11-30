import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  LoadingState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableRow,
} from '@omne-harness/ui-kit'
import { useEffect, useRef, useState } from 'react'
import {
  officeColumn,
  officePrintCopy,
  readOffice,
  type OfficeView,
} from '../model/office-preview.ts'
import type { PrintDocument } from '../model/preview-document.ts'

type State = Readonly<
  { kind: 'reading' } | { kind: 'failed'; reason: string } | { kind: 'ready'; view: OfficeView }
>

type ReaderProps = Readonly<{
  name: string
  print?: PrintDocument | undefined
  openWeb?: ((url: string) => void) | undefined
}>
export function OfficePreview({
  bytes,
  mediaType,
  ...reader
}: ReaderProps & Readonly<{ bytes: Uint8Array; mediaType: string }>) {
  const [state, setState] = useState<State>({ kind: 'reading' })
  useEffect(() => {
    let live = true
    setState({ kind: 'reading' })
    void readOffice(bytes, mediaType).then(
      view => {
        if (live) setState({ kind: 'ready', view })
      },
      error => {
        if (live)
          setState({
            kind: 'failed',
            reason: error instanceof Error ? error.message : 'Office 文件无法解码。',
          })
      },
    )
    return () => {
      live = false
    }
  }, [bytes, mediaType])
  if (state.kind === 'reading') return <LoadingState label="正在读 Office 文件…" />
  if (state.kind === 'failed') return <p role="status">{state.reason}</p>
  return <OfficeReader view={state.view} {...reader} />
}

function OfficeSelection({
  label,
  index,
  choices,
  select,
}: Readonly<{
  label: string
  index: number
  choices: readonly string[]
  select: (index: number) => void
}>) {
  return (
    <Select value={String(index)} onValueChange={value => select(Number(value))}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {choices.map((choice, at) => (
          <SelectItem key={at} value={String(at)}>
            {choice}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function OfficeReader({
  view,
  name,
  print,
  openWeb,
}: ReaderProps & Readonly<{ view: OfficeView }>) {
  const [selected, setSelected] = useState(0)
  const [rowPage, setRowPage] = useState(0)
  const [columnPage, setColumnPage] = useState(0)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const article = useRef<HTMLElement>(null)
  useEffect(() => {
    if (view.kind === 'word') article.current?.replaceChildren(view.copy.cloneNode(true))
  }, [view])
  const names =
    view.kind === 'word'
      ? []
      : view.kind === 'sheets'
        ? view.sheets.map(s => s.name)
        : view.slides.map((_, index) => `第 ${index + 1} 页`)
  const chosen = Math.min(selected, Math.max(0, names.length - 1))
  const sheet = view.kind === 'sheets' ? view.sheets[chosen] : undefined
  const rowStart = rowPage * 50,
    columnStart = columnPage * 20
  const rows = sheet?.rows.slice(rowStart, rowStart + 50) ?? []
  const columns = sheet === undefined ? 0 : Math.min(20, sheet.columns - columnStart)
  const range =
    sheet === undefined
      ? ''
      : `${officeColumn(columnStart)}${rowStart + 1}:${officeColumn(columnStart + columns - 1)}${rowStart + rows.length}`
  const scope = view.kind === 'word' ? '文档' : view.kind === 'sheets' ? '当前范围' : '当前页'
  const save = async (whole = false) => {
    if (!print || !article.current || saving) return
    setSaving(true)
    try {
      const result = await print({
        displayName: `${name}${!whole && names[chosen] ? ` - ${names[chosen]}` : ''}`,
        html: whole && view.kind !== 'word' ? officePrintCopy(view) : article.current.innerHTML,
      })
      setStatus(
        result.kind === 'saved'
          ? `${whole ? '整份文件' : scope} PDF 已保存`
          : result.kind === 'failed'
            ? result.reason
            : '',
      )
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'PDF 导出失败')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="omne-office-reader">
      <div className="omne-office-toolbar">
        {view.kind === 'slides' && (
          <span>
            第 {chosen + 1} / {names.length} 页
          </span>
        )}
        {print &&
          (view.kind === 'word' ? (
            <Button variant="ghost" disabled={saving} onClick={() => void save()}>
              导出 PDF
            </Button>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" disabled={saving}>
                  导出 PDF
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void save(true)}>
                  导出{sheet ? '整份工作簿' : '全部幻灯片'} PDF
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void save()}>导出{scope} PDF</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ))}
      </div>
      {sheet && (
        <SheetRanges
          rowCount={sheet.rows.length}
          columnCount={sheet.columns}
          rowPage={rowPage}
          columnPage={columnPage}
          setRowPage={setRowPage}
          setColumnPage={setColumnPage}
        />
      )}
      {status && <p role="status">{status}</p>}
      <div className="omne-office-canvas" data-format={view.kind}>
        {view.kind === 'slides' && view.slides.length > 1 && (
          <SlideNavigation slides={view.slides} chosen={chosen} select={setSelected} />
        )}
        <article
          ref={article}
          aria-label={name}
          className="omne-media-document"
          onClick={event => {
            const target = event.target instanceof Element ? event.target.closest('a[href]') : null
            const href = target?.getAttribute('href')
            if (href) {
              event.preventDefault()
              if (/^https?:\/\//i.test(href)) openWeb?.(href)
            }
          }}
        >
          {view.kind === 'slides' && view.slides[chosen] && (
            <img src={view.slides[chosen]} alt={`幻灯片 ${chosen + 1}`} className="w-full" />
          )}
          {sheet && (
            <p>
              工作表：{sheet.name}；当前范围：{range}。
            </p>
          )}
          {sheet && (
            <SheetTable
              rows={rows}
              columns={columns}
              rowStart={rowStart}
              columnStart={columnStart}
            />
          )}
        </article>
      </div>
      {view.kind === 'sheets' && (
        <SheetNavigation
          names={names}
          chosen={chosen}
          select={index => {
            setSelected(index)
            setRowPage(0)
            setColumnPage(0)
          }}
        />
      )}
    </div>
  )
}

function SheetRanges({
  rowCount,
  columnCount,
  rowPage,
  columnPage,
  setRowPage,
  setColumnPage,
}: Readonly<{
  rowCount: number
  columnCount: number
  rowPage: number
  columnPage: number
  setRowPage: (page: number) => void
  setColumnPage: (page: number) => void
}>) {
  return (
    (rowCount > 50 || columnCount > 20) && (
      <div className="flex gap-2">
        {rowCount > 50 && (
          <OfficeSelection
            label="行范围"
            index={rowPage}
            select={setRowPage}
            choices={Array.from(
              { length: Math.max(1, Math.ceil(rowCount / 50)) },
              (_, index) => `行 ${index * 50 + 1}–${Math.min(rowCount, (index + 1) * 50)}`,
            )}
          />
        )}
        {columnCount > 20 && (
          <OfficeSelection
            label="列范围"
            index={columnPage}
            select={setColumnPage}
            choices={Array.from(
              { length: Math.max(1, Math.ceil(columnCount / 20)) },
              (_, index) =>
                `列 ${officeColumn(index * 20)}–${officeColumn(Math.min(columnCount - 1, index * 20 + 19))}`,
            )}
          />
        )}
      </div>
    )
  )
}

type Navigation = Readonly<{ chosen: number; select: (index: number) => void }>

function SlideNavigation({
  slides,
  chosen,
  select,
}: Navigation & { readonly slides: readonly string[] }) {
  return (
    <nav aria-label="幻灯片" className="omne-office-slides">
      {slides.map((slide, index) => (
        <button
          key={index}
          type="button"
          aria-label={`第 ${index + 1} 页`}
          aria-current={index === chosen ? 'page' : undefined}
          onClick={() => select(index)}
        >
          <img src={slide} alt="" loading="lazy" />
          <span>{index + 1}</span>
        </button>
      ))}
    </nav>
  )
}

function SheetNavigation({
  names,
  chosen,
  select,
}: Navigation & { readonly names: readonly string[] }) {
  return (
    <nav aria-label="工作表" className="omne-office-sheets">
      {names.map((sheetName, index) => (
        <button
          key={sheetName}
          type="button"
          aria-current={chosen === index ? 'true' : undefined}
          onClick={() => select(index)}
        >
          {sheetName}
        </button>
      ))}
    </nav>
  )
}

function SheetTable({
  rows,
  columns,
  rowStart,
  columnStart,
}: Readonly<{
  rows: readonly (readonly string[])[]
  columns: number
  rowStart: number
  columnStart: number
}>) {
  return (
    <Table>
      <thead>
        <TableRow>
          <th aria-label="行号" />
          {Array.from({ length: columns }, (_, column) => (
            <th key={column} scope="col">
              {officeColumn(columnStart + column)}
            </th>
          ))}
        </TableRow>
      </thead>
      <TableBody>
        {rows.map((row, index) => (
          <TableRow key={index}>
            <TableCell className="text-ink-muted">{rowStart + index + 1}</TableCell>
            {row.slice(columnStart, columnStart + columns).map((cell, column) => (
              <TableCell key={column}>{cell}</TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
