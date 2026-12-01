import type { TenantId } from '@omne-harness/public-contract'
import { Button, LoadingState, SaveReceipt } from '@omne-harness/ui-kit'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { readingCopy, type PrintDocument } from '../model/preview-document.ts'
import { readWhole, type MediaClient, type Reference } from '../model/upload.ts'
import { isOfficeType } from '../model/document-types.ts'
import { mountReadingCopy } from './reading-copy.ts'
import { PdfPages, type PdfData } from './pdf-pages.tsx'

const OfficePreview = lazy(async () => ({
  default: (await import('./office-preview.tsx')).OfficePreview,
}))

type Preview = Readonly<
  | { kind: 'reading' }
  | { kind: 'failed'; reason: string }
  | { kind: 'pdf' | 'office'; bytes: Uint8Array }
  | { kind: 'document'; copy: DocumentFragment }
>
const TEXT = new Set(['text/plain', 'text/csv', 'text/markdown', 'text/html', 'application/json'])

export function FilePreview({
  client,
  tenant,
  medium,
  name,
  openWeb,
  print,
  pdfData,
}: Readonly<{
  client: MediaClient
  tenant: TenantId
  medium: Reference
  name: string
  openWeb?: ((url: string) => void) | undefined
  print?: PrintDocument | undefined
  pdfData?: PdfData | undefined
}>) {
  const article = useRef<HTMLElement>(null)
  const [view, setView] = useState<Preview>({ kind: 'reading' })
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const [saved, setSaved] = useState<number>()
  const pdf = medium.mediaType === 'application/pdf'
  const office = isOfficeType(medium.mediaType)
  const supported = pdf || office || TEXT.has(medium.mediaType)
  useEffect(() => {
    if (!supported) return undefined
    let live = true
    void readWhole({ client, tenant, ref: medium, target: null })
      .then(read => {
        if (!live) return
        if (read.kind === 'unreadable') return setView({ kind: 'failed', reason: read.reason })
        if (read.mediaType !== medium.mediaType || String(read.bytes.byteLength) !== medium.bytes)
          return setView({ kind: 'failed', reason: '读取的文件与所选版本不符。' })
        setView(
          pdf || office
            ? { kind: pdf ? 'pdf' : 'office', bytes: read.bytes }
            : { kind: 'document', copy: readingCopy(read.bytes, medium.mediaType) },
        )
      })
      .catch(() => {
        if (live) setView({ kind: 'failed', reason: '文件无法解码。' })
      })
    return () => {
      live = false
    }
  }, [client, tenant, medium.key, medium.digest, supported, pdf, office])
  useEffect(() => {
    if (view.kind === 'document' && article.current)
      return mountReadingCopy(article.current, view.copy, openWeb)
  }, [view, openWeb])
  const exportPdf = async () => {
    if (!print || !article.current || saving) return
    setSaving(true)
    try {
      const result = await print({ html: article.current.innerHTML, displayName: name })
      setStatus(result.kind === 'failed' ? result.reason : '')
      setSaved(result.kind === 'saved' ? Date.now() : undefined)
    } catch {
      setStatus('PDF 导出失败')
    } finally {
      setSaving(false)
    }
  }
  if (!supported) return <p role="status">这种格式不能预览，可以用「取回」保存原件。</p>
  if (view.kind === 'reading') return <LoadingState label="正在读文件…" />
  if (view.kind === 'failed') return <p role="status">{view.reason}</p>
  if (view.kind === 'office')
    return (
      <Suspense fallback={<LoadingState label="正在打开 Office 文件…" />}>
        <OfficePreview
          bytes={view.bytes}
          mediaType={medium.mediaType}
          name={name}
          print={print}
          openWeb={openWeb}
        />
      </Suspense>
    )
  if (view.kind === 'pdf') return <PdfPages bytes={view.bytes} data={pdfData} />
  return (
    <>
      {print && (
        <div className="omne-office-toolbar">
          <Button variant="ghost" disabled={saving} onClick={() => void exportPdf()}>
            导出 PDF
          </Button>
        </div>
      )}
      {status && <p role="status">{status}</p>}
      <SaveReceipt at={saved} />
      <article ref={article} aria-label={name} className="omne-media-document" />
    </>
  )
}
