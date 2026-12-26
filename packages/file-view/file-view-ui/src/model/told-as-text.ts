import {
  bytesAreText,
  SNIFFED_BYTES,
  type FileContent,
  type FileSource,
} from '@omne-harness/file-view-contract'

export type ToldAsText = 'yes' | 'no' | 'unknown'

export const contentIsText = (content: FileContent): boolean =>
  typeof content === 'string' && !content.includes('\u0000')

export async function sniffed(source: FileSource): Promise<ToldAsText> {
  const { bytes } = source.facts()
  const to = Math.min(SNIFFED_BYTES, bytes)
  const read = await source.read({ from: 0, to }).catch(() => null)
  if (read?.kind !== 'read') return 'unknown'
  return bytesAreText(read.bytes, to < bytes) ? 'yes' : 'no'
}
