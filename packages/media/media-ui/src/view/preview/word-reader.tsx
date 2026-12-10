import { PreviewTools } from './preview-tools.tsx'
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@omne-harness/ui-kit'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { OfficeView } from '../../model/office-preview.ts'
import type { PrintDocument } from '../../model/preview-document.ts'
import { usePdfExport } from './pdf-export.tsx'

type Word = Extract<OfficeView, { kind: 'word' }>
const options = [
  ['fit', '适合页宽'],
  ['100', '100%'],
  ['125', '125%'],
] as const

function printable(view: Word): string {
  const css = view.styles.replaceAll('<', '\\3c ')
  return `<style>${css}@media print{.docx-wrapper{padding:0}section.docx{break-after:page}section.docx:last-child{break-after:auto}}</style>${view.pages}`
}

export function WordReader({
  view,
  name,
  openWeb,
  print,
}: Readonly<{
  view: Word
  name: string
  openWeb?: ((url: string) => void) | undefined
  print?: PrintDocument | undefined
}>) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [doc, setDoc] = useState<Document | null>(null)
  const [zoom, setZoom] = useState('fit')
  const exporting = usePdfExport(print)
  const source = useMemo(
    () =>
      `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>:root{color-scheme:light dark}html,body{margin:0}.docx-wrapper{min-height:100vh;box-sizing:border-box}section.docx{max-width:none}</style>${printable(view)}<style>@media screen{html,body,.docx-wrapper{background:transparent}.docx-wrapper{padding:1em}.docx-wrapper>section.docx{width:210mm;min-height:297mm;color-scheme:light;background:Canvas;color:CanvasText;outline:1px solid GrayText;box-shadow:none}}</style>`,
    [view],
  )
  useEffect(() => {
    const host = frame.current
    const wrapper = doc?.querySelector<HTMLElement>('.docx-wrapper')
    if (!host || !doc || !wrapper) return
    const paper = wrapper.querySelector<HTMLElement>('section.docx')
    if (!paper) return
    const fit = () => {
      if (!host.checkVisibility()) return
      const width = paper.offsetWidth || 794
      wrapper.style.zoom = String(
        zoom === 'fit'
          ? Math.min(1.25, Math.max(0.1, (host.clientWidth - 32) / width))
          : Number(zoom) / 100,
      )
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(host)
    const follow = (event: MouseEvent) => {
      const target = event.target as Element | null
      const href = target?.closest?.('a[href]')?.getAttribute('href')
      if (!href) return
      event.preventDefault()
      if (/^https?:\/\//i.test(href)) openWeb?.(href)
      else if (href.startsWith('#')) {
        let anchor: string
        try {
          anchor = decodeURIComponent(href.slice(1))
        } catch {
          return
        }
        doc.querySelector(`[data-report-anchor="${CSS.escape(anchor)}"]`)?.scrollIntoView()
      }
    }
    doc.addEventListener('click', follow)
    return () => {
      observer.disconnect()
      doc.removeEventListener('click', follow)
    }
  }, [doc, zoom, openWeb])
  return (
    <div className="omne-word-reader">
      <PreviewTools>
        <Select value={zoom} onValueChange={setZoom}>
          <SelectTrigger aria-label="文档缩放">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {exporting.offered && (
          <Button
            variant="ghost"
            disabled={exporting.saving}
            onClick={() => void exporting.run(() => ({ displayName: name, html: printable(view) }))}
          >
            导出 PDF
          </Button>
        )}
      </PreviewTools>
      {exporting.receipt}
      <iframe
        ref={frame}
        title={name}
        sandbox="allow-same-origin"
        referrerPolicy="no-referrer"
        srcDoc={source}
        onLoad={() => setDoc(frame.current?.contentDocument ?? null)}
      />
    </div>
  )
}
