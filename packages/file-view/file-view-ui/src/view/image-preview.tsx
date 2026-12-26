import { Picture } from '@omne-harness/ui-kit'
import { useObjectUrl } from './object-url.ts'
import type { WholeViewProps } from './whole-view.ts'

export function ImagePreview({ bytes, file }: WholeViewProps) {
  const url = useObjectUrl(bytes, file.mediaType)
  if (url === undefined) return null
  return (
    <div className="omne-media-image-preview">
      <Picture src={url} alt={file.name} />
    </div>
  )
}
