import { BackIcon, IconButton, LoadingState } from '@omne-harness/ui-kit'
import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, PDFDocumentLoadingTask } from 'unpdf/pdfjs'
import { PAGING_KEYS, pageStep } from '../../model/page-step.ts'
import { PreviewTools } from './preview-tools.tsx'

/** Where the host serves pdf.js's character maps and standard fonts, for PDFs that do not embed their fonts. */
export type PdfData = Readonly<{ cMapUrl: string; standardFontDataUrl: string }>

/** PDF originals stay in memory. Render one bounded page at a time; never execute PDF actions. */
export function PdfPages({
  bytes,
  data,
}: Readonly<{ bytes: Uint8Array; data?: PdfData | undefined }>) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [pdf, setPdf] = useState<PDFDocumentProxy>()
  const [page, setPage] = useState(1)
  const [error, setError] = useState(false)
  useEffect(() => {
    let live = true
    let loading: PDFDocumentLoadingTask | undefined
    void import('unpdf/pdfjs')
      .then(async ({ getDocument }) => {
        if (!live) return
        loading = getDocument({
          data: bytes.slice(),
          useSystemFonts: true,
          maxImageSize: 16_777_216,
          useWorkerFetch: false,
          ...data,
        })
        const opened = await loading.promise
        if (live) setPdf(opened)
      })
      .catch(() => {
        if (live) setError(true)
      })
    return () => {
      live = false
      void loading?.destroy()
    }
  }, [bytes, data])
  useEffect(() => {
    const paper = canvas.current
    if (!pdf || !paper) return undefined
    let live = true
    let cancel: (() => void) | undefined
    void pdf
      .getPage(page)
      .then(async source => {
        if (!live) return
        const unit = source.getViewport({ scale: 1 })
        const viewport = source.getViewport({
          scale: Math.min(2, 2048 / Math.max(unit.width, unit.height)),
        })
        paper.width = Math.max(1, Math.floor(viewport.width))
        paper.height = Math.max(1, Math.floor(viewport.height))
        const task = source.render({ canvas: paper, viewport })
        cancel = () => task.cancel()
        await task.promise
      })
      .catch(() => {
        if (live) setError(true)
      })
    return () => {
      live = false
      cancel?.()
    }
  }, [pdf, page])
  if (error) return <p role="status">无法显示这份 PDF，可以用「取回」保存原件。</p>
  if (!pdf) return <LoadingState label="正在打开 PDF…" />
  const turn = (key: string) => setPage(pageStep(page - 1, pdf.numPages, key) + 1)
  return (
    <div className="omne-media-pages">
      <PreviewTools>
        <nav aria-label="PDF 分页" className="omne-preview-pager">
          <IconButton
            label="上一页"
            size="icon-compact"
            disabled={page === 1}
            onClick={() => turn('PageUp')}
          >
            <BackIcon aria-hidden="true" />
          </IconButton>
          <span aria-live="polite">
            第 {page} / {pdf.numPages} 页
          </span>
          <IconButton
            label="下一页"
            size="icon-compact"
            disabled={page >= pdf.numPages}
            onClick={() => turn('PageDown')}
          >
            <BackIcon aria-hidden="true" className="omne-media-forward" />
          </IconButton>
        </nav>
      </PreviewTools>
      <div className="omne-media-stage">
        <canvas
          ref={canvas}
          aria-label={`PDF 第 ${page} 页`}
          role="img"
          tabIndex={0}
          aria-keyshortcuts="ArrowLeft ArrowRight PageUp PageDown Home End"
          onKeyDown={event => {
            if (!PAGING_KEYS.includes(event.key)) return
            event.preventDefault()
            turn(event.key)
          }}
        />
      </div>
    </div>
  )
}
