import { Picture } from '@omne-harness/ui-kit'
import { useObjectUrl } from './object-url.ts'
import type { PreviewerProps } from './previewers.ts'

export function ImagePreview({ bytes, mediaType, facts }: PreviewerProps) {
  const url = useObjectUrl(bytes, mediaType)
  if (url === undefined) return null
  return (
    <div className="omne-media-image-preview">
      <Picture src={url} alt={facts.name} />
    </div>
  )
}
