import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  LoadingState,
  SaveReceipt,
} from '@omne-harness/ui-kit'
import { useEffect, useRef, useState } from 'react'
import { officePrintCopy, readOffice, type OfficeView } from '../model/office-preview.ts'
import { SlideReader } from './slide-reader.tsx'
import { WordReader } from './word-reader.tsx'
import { WorksheetReader } from './worksheet-reader.tsx'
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
  if (state.view.kind === 'word') return <WordReader view={state.view} {...reader} />
  return <OfficeReader view={state.view} {...reader} />
}

function OfficeReader({
  view,
  name,
  print,
}: ReaderProps & Readonly<{ view: Exclude<OfficeView, { kind: 'word' }> }>) {
  const [selected, setSelected] = useState(0)
  const [rowPage, setRowPage] = useState(0)
  const [columnPage, setColumnPage] = useState(0)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const [saved, setSaved] = useState<number>()
  const article = useRef<HTMLElement>(null)
  const names =
    view.kind === 'sheets'
      ? view.sheets.map(s => s.name)
      : view.slides.map((_, index) => `第 ${index + 1} 页`)
  const chosen = Math.min(selected, Math.max(0, names.length - 1))
  const sheet = view.kind === 'sheets' ? view.sheets[chosen] : undefined
  const scope = view.kind === 'sheets' ? '当前范围' : '当前页'
  const save = async (whole = false) => {
    if (!print || !article.current || saving) return
    setSaving(true)
    try {
      const result = await print({
        displayName: `${name}${!whole && names[chosen] ? ` - ${names[chosen]}` : ''}`,
        html: whole ? officePrintCopy(view) : article.current.innerHTML,
      })
      setStatus(result.kind === 'failed' ? result.reason : '')
      setSaved(result.kind === 'saved' ? Date.now() : undefined)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'PDF 导出失败')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="omne-office-reader">
      <div className="omne-office-toolbar">
        <strong>{view.kind === 'slides' ? 'PowerPoint' : 'Excel'}</strong>
        {print && (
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
        )}
      </div>
      {status && <p role="status">{status}</p>}
      <SaveReceipt at={saved} />
      {view.kind === 'sheets' ? (
        <WorksheetReader
          sheets={view.sheets}
          chosen={chosen}
          select={setSelected}
          rowPage={rowPage}
          columnPage={columnPage}
          setRowPage={setRowPage}
          setColumnPage={setColumnPage}
          article={article}
          name={name}
        />
      ) : (
        <SlideReader
          slides={view.slides}
          chosen={chosen}
          select={setSelected}
          article={article}
          name={name}
        />
      )}
    </div>
  )
}
