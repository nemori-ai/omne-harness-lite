import { useObjectUrl } from './object-url.ts'
import type { PreviewerProps } from './previewers.ts'

export function VideoPreview({ bytes, mediaType, facts }: PreviewerProps) {
  const url = useObjectUrl(bytes, mediaType)
  if (url === undefined) return null
  return (
    <video
      className="omne-media-video"
      controls
      preload="metadata"
      aria-label={facts.name}
      src={url}
    />
  )
}
