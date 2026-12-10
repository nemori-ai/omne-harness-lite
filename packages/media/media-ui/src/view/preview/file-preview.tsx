import type { TenantId } from '@omne-harness/public-contract'
import { LoadingState } from '@omne-harness/ui-kit'
import { Suspense, useEffect, useState } from 'react'
import type { PrintDocument } from '../../model/preview-document.ts'
import { readWhole, type MediaClient, type Reference } from '../../model/upload.ts'
import type { PdfData } from './pdf-pages.tsx'
import { previewerOf } from './previewers.ts'

type Read = Readonly<
  { kind: 'reading' } | { kind: 'failed'; reason: string } | { kind: 'read'; bytes: Uint8Array }
>

/** Reads the chosen version once and checks it is that version; a media type with no previewer reads nothing. */
function useOriginal(
  client: MediaClient,
  tenant: TenantId,
  medium: Reference,
  wanted: boolean,
): Read {
  const [read, setRead] = useState<Read>({ kind: 'reading' })
  useEffect(() => {
    if (!wanted) return undefined
    let live = true
    void readWhole({ client, tenant, ref: medium, target: null })
      .then(answer => {
        if (!live) return
        if (answer.kind === 'unreadable') return setRead({ kind: 'failed', reason: answer.reason })
        const same =
          answer.mediaType === medium.mediaType && String(answer.bytes.byteLength) === medium.bytes
        setRead(
          same
            ? { kind: 'read', bytes: answer.bytes }
            : { kind: 'failed', reason: '读取的文件与所选版本不符。' },
        )
      })
      .catch(() => {
        if (live) setRead({ kind: 'failed', reason: '文件无法解码。' })
      })
    return () => {
      live = false
    }
  }, [client, tenant, medium.key, medium.digest, wanted])
  return read
}

/** The preview of one delivered file: the shell reads it, the previewer of its media type draws it. */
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
  const previewer = previewerOf(medium.mediaType)
  const read = useOriginal(client, tenant, medium, previewer !== undefined)
  if (previewer === undefined)
    return <p role="status">这种格式不能预览，可以用「取回」保存原件。</p>
  if (read.kind === 'reading') return <LoadingState label="正在读文件…" />
  if (read.kind === 'failed') return <p role="status">{read.reason}</p>
  const View = previewer.view
  return (
    <Suspense fallback={<LoadingState label={previewer.opening ?? '正在读文件…'} />}>
      <View
        bytes={read.bytes}
        mediaType={medium.mediaType}
        name={name}
        openWeb={openWeb}
        print={print}
        pdfData={pdfData}
      />
    </Suspense>
  )
}
