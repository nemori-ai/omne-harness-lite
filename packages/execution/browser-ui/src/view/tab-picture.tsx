import type { BrowserPicture } from '@omne-harness/browser-protocol'
import { Picture } from '@omne-harness/ui-kit'
import { useEffect, useMemo } from 'react'

export function TabPicture({ picture, alt }: Readonly<{ picture: BrowserPicture; alt: string }>) {
  const src = useMemo(
    () => URL.createObjectURL(new Blob([picture.bytes as BlobPart], { type: 'image/png' })),
    [picture.bytes],
  )
  useEffect(() => () => URL.revokeObjectURL(src), [src])
  return <Picture src={src} alt={alt} />
}
