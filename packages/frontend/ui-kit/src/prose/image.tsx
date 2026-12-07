import { createMarkdownImage, type ImageLabels } from '@ai-markdown/react/components/image'
import { type ComponentProps } from 'react'

import {
  BackIcon,
  CloseIcon,
  CompareIcon,
  DownloadIcon,
  FailedIcon,
  ImageIcon,
  UndoIcon,
  ViewIcon,
} from '../icons/index.ts'
import { EnlargeIcon, ReduceIcon } from '../icons/kit-only.ts'
import { IconButton } from '../patterns/icon-button.tsx'
import { saveBlob } from './save-file.ts'
import { useWords } from './words.ts'

const WEB = new Set(['https:', 'http:'])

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

type Held = readonly (readonly [Element, number, number])[]

let held: Held = []

export function scrollersOf(element: Element): Held {
  const found: [Element, number, number][] = []
  for (let at = element.parentElement; at !== null; at = at.parentElement) {
    if (at.scrollHeight > at.clientHeight || at.scrollWidth > at.clientWidth)
      found.push([at, at.scrollTop, at.scrollLeft])
  }
  return found
}

export function restoreScroll(): void {
  for (const [element, top, left] of held) {
    element.scrollTop = top
    element.scrollLeft = left
  }
  held = []
}

const GalleryImage = createMarkdownImage({
  labels: useImageLabels,
  preview: {
    onOpenChange: (open, { item }) => {
      held = !open && item?.id instanceof Element ? scrollersOf(item.id) : []
    },
  },
  icons: {
    placeholder: ImageIcon,
    error: FailedIcon,
    preview: ViewIcon,
    gallery: ViewIcon,
    close: CloseIcon,
    prev: BackIcon,
    next: <BackIcon className="rotate-180" aria-hidden="true" />,
    zoomIn: EnlargeIcon,
    zoomOut: ReduceIcon,
    rotateLeft: UndoIcon,
    rotateRight: <UndoIcon className="-scale-x-100" aria-hidden="true" />,
    flipX: CompareIcon,
    flipY: <CompareIcon className="rotate-90" aria-hidden="true" />,
  },
})

export function imageFileName(address: string): string {
  try {
    const last = new URL(address).pathname.split('/').filter(Boolean).at(-1)
    return last === undefined || last === '' ? 'image' : decodeURIComponent(last)
  } catch {
    return 'image'
  }
}

async function downloadImage(address: string): Promise<void> {
  try {
    const answer = await fetch(address, { referrerPolicy: 'no-referrer', credentials: 'omit' })
    if (!answer.ok) throw new Error(String(answer.status))
    saveBlob(await answer.blob(), imageFileName(address))
  } catch {
    window.open(address, '_blank', 'noopener,noreferrer')
  }
}

function holdScroll(element: HTMLElement | null): (() => void) | undefined {
  if (element === null) return undefined
  const restoreAfterFocus = (): void => {
    if (held.length > 0) queueMicrotask(restoreScroll)
  }
  element.addEventListener('focusin', restoreAfterFocus)
  return () => element.removeEventListener('focusin', restoreAfterFocus)
}

export function ProseImage({
  src,
  alt,
  node: _node,
}: ComponentProps<'img'> & { readonly node?: unknown }) {
  const words = useWords()
  if (typeof src !== 'string' || !onTheWeb(src))
    return alt ? <span className="omne-prose-image-words">{alt}</span> : null
  return (
    <span className="omne-image" ref={holdScroll}>
      <GalleryImage src={src} alt={alt ?? ''} loading="lazy" referrerPolicy="no-referrer" />
      <span className="omne-image-actions">
        <IconButton
          label={words.downloadImage}
          size="icon-compact"
          onClick={() => void downloadImage(src)}
        >
          <DownloadIcon aria-hidden="true" />
        </IconButton>
      </span>
    </span>
  )
}
