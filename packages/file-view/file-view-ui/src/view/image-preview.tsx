import { Picture } from '@omne-harness/ui-kit'
import { useEffect, useMemo, useState } from 'react'
import { hasOwnWidth } from '../model/svg-size.ts'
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

const useHasOwnWidth = ({ bytes, file: { mediaType } }: Shown): boolean =>
  useMemo(() => hasOwnWidth(bytes, mediaType), [bytes, mediaType])

function OneImage({ bytes, file }: Shown) {
  const url = useObjectUrl(bytes, file.mediaType)
  const isSized = useHasOwnWidth({ bytes, file })
  if (url === undefined) return null
  return (
    <div className="omne-media-image-preview">
      <Picture src={url} alt={file.name} fillsWidth={!isSized} />
    </div>
  )
}

/** How wide a picture is by itself; null until that is known, and for one that has no size of its own. */
function useOwnWidth({ bytes, file }: Shown): number | null {
  const url = useObjectUrl(bytes, file.mediaType)
  const isSized = useHasOwnWidth({ bytes, file })
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    setWidth(null)
    if (url === undefined) return undefined
    const image = new Image()
    image.onload = () => setWidth(image.naturalWidth > 0 ? image.naturalWidth : null)
    image.src = url
    return () => void (image.onload = null)
  }, [url])
  return isSized ? width : null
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
