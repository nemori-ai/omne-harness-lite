import { createMarkdownImage, type ImageLabels } from '@ai-markdown/react/components/image'
import { createContext, useContext, type ComponentProps } from 'react'

import { DownloadIcon, FailedIcon, ImageIcon } from '../icons/index.ts'
import { IconButton } from '../patterns/icon-button.tsx'
import { Picture } from '../patterns/picture.tsx'
import { saveBlob } from './save-file.ts'
import { useWords } from './words.ts'

const WEB = new Set(['https:', 'http:'])

export const EMBEDDED_IMAGE = /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z\d+/=\s]+$/i

export const EmbeddedImagesContext = createContext(false)

export function onTheWeb(address: string): boolean {
  try {
    return WEB.has(new URL(address).protocol)
  } catch {
    return false
  }
}

function useImageLabels(): ImageLabels {
  const words = useWords()
  return {
    loading: words.imageLoading,
    loadFailed: words.imageLoadFailed,
    generating: words.imageGenerating,
    open: words.openImage,
    preview: words.imagePreview,
    actions: words.imageActions,
    close: words.closeImage,
    prev: words.previousImage,
    next: words.nextImage,
    rotateLeft: words.rotateLeft,
    rotateRight: words.rotateRight,
    zoomIn: words.zoomIn,
    zoomOut: words.zoomOut,
    flipX: words.flipHorizontally,
    flipY: words.flipVertically,
  }
}

const GeneratingImage = createMarkdownImage({
  labels: useImageLabels,
  icons: { placeholder: ImageIcon, error: FailedIcon },
  preview: false,
})

export function imageFileName(address: string): string {
  const embedded = /^data:image\/([a-z]+)[;,]/i.exec(address)
  if (embedded !== null) return `image.${(embedded[1] ?? '').toLowerCase().replace('jpeg', 'jpg')}`
  if (!onTheWeb(address)) return 'image'
  try {
    const last = new URL(address).pathname.split('/').filter(Boolean).at(-1)
    return last === undefined || last === '' ? 'image' : decodeURIComponent(last)
  } catch {
    return 'image'
  }
}

function embeddedBlob(address: string): Blob {
  const [head = '', body = ''] = address.split(',')
  const bytes = Uint8Array.from(atob(body.replace(/\s/g, '')), char => char.charCodeAt(0))
  return new Blob([bytes], { type: head.slice('data:'.length).split(';')[0] ?? '' })
}

async function downloadImage(address: string): Promise<void> {
  if (EMBEDDED_IMAGE.test(address)) return saveBlob(embeddedBlob(address), imageFileName(address))
  try {
    const answer = await fetch(address, { referrerPolicy: 'no-referrer', credentials: 'omit' })
    if (!answer.ok) throw new Error(String(answer.status))
    saveBlob(await answer.blob(), imageFileName(address))
  } catch {
    window.open(address, '_blank', 'noopener,noreferrer')
  }
}

const GENERATING = 'generating'

export function ProseImage({
  src,
  alt,
  node: _node,
  'data-status': status,
}: ComponentProps<'img'> & { readonly node?: unknown; readonly 'data-status'?: unknown }) {
  const words = useWords()
  const embedded = useContext(EmbeddedImagesContext)
  if (status === GENERATING)
    return (
      <span className="omne-image">
        <GeneratingImage alt={alt ?? ''} data-status={GENERATING} />
      </span>
    )
  if (typeof src !== 'string' || !(onTheWeb(src) || (embedded && EMBEDDED_IMAGE.test(src))))
    return alt ? <span className="omne-prose-image-words">{alt}</span> : null
  return (
    <Picture src={src} alt={alt ?? ''} loading="lazy" referrerPolicy="no-referrer">
      <IconButton
        label={words.downloadImage}
        size="icon-compact"
        onClick={() => void downloadImage(src)}
      >
        <DownloadIcon aria-hidden="true" />
      </IconButton>
    </Picture>
  )
}
