import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  LoadingState,
} from '@omne-harness/ui-kit'
import { useEffect, useRef, useState } from 'react'
import { officePrintCopy, readOffice, type OfficeView } from '../../model/office-preview.ts'
import { SlideReader } from './slide-reader.tsx'
import { WordReader } from './word-reader.tsx'
import { WorksheetReader } from './worksheet-reader.tsx'
import type { PrintDocument } from '../../model/preview-document.ts'
import { usePdfExport } from './pdf-export.tsx'
import type { PreviewerProps } from './previewers.ts'

type State = Readonly<
  { kind: 'reading' } | { kind: 'failed'; reason: string } | { kind: 'ready'; view: OfficeView }
>

type ReaderProps = Readonly<{
  name: string
  print?: PrintDocument | undefined
  openWeb?: ((url: string) => void) | undefined
}>
export function OfficePreview({ bytes, mediaType, name, print, openWeb }: PreviewerProps) {
  const reader = { name, print, openWeb }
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
  const exporting = usePdfExport(print)
  const article = useRef<HTMLElement>(null)
  const names =
    view.kind === 'sheets'
      ? view.sheets.map(s => s.name)
      : view.slides.map((_, index) => `第 ${index + 1} 页`)
  const chosen = Math.min(selected, Math.max(0, names.length - 1))
  const sheet = view.kind === 'sheets' ? view.sheets[chosen] : undefined
  const scope = view.kind === 'sheets' ? '当前范围' : '当前页'
  const save = (whole = false) =>
    exporting.run(() =>
      article.current === null
        ? undefined
        : {
            displayName: `${name}${!whole && names[chosen] ? ` - ${names[chosen]}` : ''}`,
            html: whole ? officePrintCopy(view) : article.current.innerHTML,
          },
    )
  return (
    <div className="omne-office-reader">
      <div className="omne-office-toolbar">
        <strong>{view.kind === 'slides' ? 'PowerPoint' : 'Excel'}</strong>
        {exporting.offered && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" disabled={exporting.saving}>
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
      {exporting.receipt}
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
