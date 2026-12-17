const HIGH_SURROGATE_FIRST = 0xd800
const HIGH_SURROGATE_LAST = 0xdbff

/** The bytes a text takes inside a command: its JSON string, quotes and escapes with it. */
export const commandTextBytes = (text: string): number =>
  Buffer.byteLength(JSON.stringify(text), 'utf8')

function sliceEnd(text: string, from: number, size: number): number {
  const end = Math.min(text.length, from + size)
  const last = text.charCodeAt(end - 1)
  const splits = end < text.length && last >= HIGH_SURROGATE_FIRST && last <= HIGH_SURROGATE_LAST
  return splits && end - 1 > from ? end - 1 : end
}

/**
 * Chunks of at most `bytes` command bytes that join back to the text. A chunk is at least one
 * character and splits no surrogate pair, so `bytes` must hold the largest written character.
 */
export function textChunks(text: string, bytes: number): readonly string[] {
  const chunks: string[] = []
  for (let from = 0; from < text.length;) {
    let size = bytes
    let end = sliceEnd(text, from, size)
    for (let written = commandTextBytes(text.slice(from, end)); written > bytes && size > 1;) {
      size = Math.max(1, Math.min(size - 1, Math.floor((size * bytes) / written)))
      end = sliceEnd(text, from, size)
      written = commandTextBytes(text.slice(from, end))
    }
    chunks.push(text.slice(from, end))
    from = end
  }
  return chunks
}
