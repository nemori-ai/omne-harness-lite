import {
  Button,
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

export function OfficePreview({
  bytes,
  mediaType,
  name,
  print,
  openWeb,
}: Readonly<{
  bytes: Uint8Array
  mediaType: string
  name: string
  print?: PrintDocument | undefined
  openWeb?: ((url: string) => void) | undefined
}>) {
  const [state, setState] = useState<State>({ kind: 'reading' })
  const [selected, setSelected] = useState(0)
  const [rowPage, setRowPage] = useState(0)
  const [columnPage, setColumnPage] = useState(0)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const article = useRef<HTMLElement>(null)
  useEffect(() => {
    let live = true
    setState({ kind: 'reading' })
    setSelected(0)
    setRowPage(0)
    setColumnPage(0)
    setStatus('')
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
  useEffect(() => {
    if (state.kind === 'ready' && state.view.kind === 'word')
      article.current?.replaceChildren(state.view.copy.cloneNode(true))
  }, [state])
  if (state.kind === 'reading') return <LoadingState label="正在读 Office 文件…" />
  if (state.kind === 'failed') return <p role="status">{state.reason}</p>
  const { view } = state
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
        displayName: `${name}${names[chosen] ? ` - ${names[chosen]}` : ''}`,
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
    <div className="grid min-w-0 gap-3">
      <p className="text-sm text-ink-muted">
        只读预览。
        {view.kind === 'sheets'
          ? '显示文件内的缓存值，不重新计算公式。'
          : view.kind === 'slides'
            ? '幻灯片为近似排版，动画与嵌入对象不播放。'
            : '显示正文、表格与内嵌图片，排版可能与 Word 不同。'}
      </p>
      {names.length > 0 && (
        <Select
          value={String(chosen)}
          onValueChange={value => {
            setSelected(Number(value))
            setRowPage(0)
            setColumnPage(0)
          }}
        >
          <SelectTrigger aria-label={view.kind === 'sheets' ? '工作表' : '幻灯片'}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {names.map((label, index) => (
              <SelectItem key={index} value={String(index)}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {sheet && (
        <div className="flex gap-2">
          <Select value={String(rowPage)} onValueChange={value => setRowPage(Number(value))}>
            <SelectTrigger aria-label="行范围">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from(
                { length: Math.max(1, Math.ceil(sheet.rows.length / 50)) },
                (_, index) => (
                  <SelectItem key={index} value={String(index)}>
                    行 {index * 50 + 1}–{Math.min(sheet.rows.length, (index + 1) * 50)}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
          <Select value={String(columnPage)} onValueChange={value => setColumnPage(Number(value))}>
            <SelectTrigger aria-label="列范围">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: Math.max(1, Math.ceil(sheet.columns / 20)) }, (_, index) => (
                <SelectItem key={index} value={String(index)}>
                  列 {officeColumn(index * 20)}–
                  {officeColumn(Math.min(sheet.columns - 1, index * 20 + 19))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {print && (
        <Button variant="ghost" disabled={saving} onClick={() => void save()}>
          导出{scope} PDF
        </Button>
      )}
      {print && view.kind !== 'word' && (
        <Button variant="ghost" disabled={saving} onClick={() => void save(true)}>
          导出{view.kind === 'sheets' ? '整份工作簿' : '全部幻灯片'} PDF
        </Button>
      )}
      {status && <p role="status">{status}</p>}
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
            工作表：{sheet.name}；当前范围：{range}。仅导出此范围。
          </p>
        )}
        {sheet && (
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
        )}
      </article>
    </div>
  )
}
