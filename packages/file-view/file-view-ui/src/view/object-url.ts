import { useEffect, useState } from 'react'

/** An address the page can load the bytes from, given back when they are no longer shown. */
export function useObjectUrl(bytes: Uint8Array, mediaType: string): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mediaType }))
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [bytes, mediaType])
  return url
}
