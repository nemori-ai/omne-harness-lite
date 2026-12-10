import { Picture } from '@omne-harness/ui-kit'
import { useEffect, useState } from 'react'
import type { PreviewerProps } from './previewers.ts'

export function ImagePreview({ bytes, mediaType, name }: PreviewerProps) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mediaType }))
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [bytes, mediaType])
  if (url === undefined) return null
  return (
    <div className="omne-media-image-preview">
      <Picture src={url} alt={name} />
    </div>
  )
}
