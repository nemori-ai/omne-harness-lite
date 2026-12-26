import type { FileContent, FileSource } from '@omne-harness/file-view-contract'

/** Of a file its view reads by parts, this much of the beginning tells whether it is text. */
export const SNIFFED_BYTES = 64 * 1024

export type ToldAsText = 'yes' | 'no' | 'unknown'

export const contentIsText = (content: FileContent): boolean =>
  typeof content === 'string' && !content.includes('\u0000')

/** The end may cut a character in two: that is no fault of the file. */
function beginsAsText(bytes: Uint8Array, isCut: boolean): boolean {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: isCut })
    return !text.includes('\u0000')
  } catch {
    return false
  }
}

export async function sniffed(source: FileSource): Promise<ToldAsText> {
  const { bytes } = source.facts()
  const to = Math.min(SNIFFED_BYTES, bytes)
  const read = await source.read({ from: 0, to }).catch(() => null)
  if (read?.kind !== 'read') return 'unknown'
  return beginsAsText(read.bytes, to < bytes) ? 'yes' : 'no'
}
