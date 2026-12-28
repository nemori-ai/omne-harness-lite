import { Picture } from '@omne-harness/ui-kit'
import { useEffect, useState } from 'react'
import { CompareSides } from './compare-sides.tsx'
import { useObjectUrl } from './object-url.ts'
import type { WholeViewProps } from './whole-view.ts'

type Shown = Pick<WholeViewProps, 'bytes' | 'file'>

export function ImagePreview({ bytes, file, before }: WholeViewProps) {
  return before === null || before.bytes === null ? (
    <OneImage bytes={bytes} file={file} />
  ) : (
    <TwoImages before={{ bytes: before.bytes, file: before.file }} after={{ bytes, file }} />
  )
}

function OneImage({ bytes, file }: Shown) {
  const url = useObjectUrl(bytes, file.mediaType)
  if (url === undefined) return null
  return (
    <div className="omne-media-image-preview">
      <Picture src={url} alt={file.name} />
    </div>
  )
}

/** How wide a picture is by itself; null until that is known, and for one that has no size of its own. */
function useOwnWidth({ bytes, file }: Shown): number | null {
  const url = useObjectUrl(bytes, file.mediaType)
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    setWidth(null)
    if (url === undefined) return undefined
    const image = new Image()
    image.onload = () => setWidth(image.naturalWidth > 0 ? image.naturalWidth : null)
    image.src = url
    return () => void (image.onload = null)
  }, [url])
  return width
}

/** Two versions of a picture at one scale: that at which the wider of them has room. */
function TwoImages({ before, after }: Readonly<{ before: Shown; after: Shown }>) {
  const [old, now] = [useOwnWidth(before), useOwnWidth(after)]
  const widest = old === null || now === null ? null : Math.max(old, now)
  const scaled = (width: number | null) =>
    width === null || widest === null
      ? undefined
      : { width: `min(${String(width)}px, ${String((100 * width) / widest)}%)` }
  return (
    <CompareSides
      before={
        <div className="omne-compare-picture" style={scaled(old)}>
          <OneImage {...before} />
        </div>
      }
      after={
        <div className="omne-compare-picture" style={scaled(now)}>
          <OneImage {...after} />
        </div>
      }
    />
  )
}
