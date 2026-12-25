import type { FileHandle } from 'node:fs/promises'

export function isByteCount(value: number | undefined): boolean {
  return value === undefined || (Number.isSafeInteger(value) && value >= 0)
}

export async function readRange(
  handle: FileHandle,
  offsetBytes: number,
  limitBytes: number | undefined,
): Promise<{ readonly bytes: Uint8Array; readonly eof: boolean }> {
  const chunks: Uint8Array[] = []
  let total = 0
  let position = offsetBytes
  let eof = false
  while (limitBytes === undefined || total < limitBytes) {
    const want = limitBytes === undefined ? 64 * 1024 : Math.min(64 * 1024, limitBytes - total)
    const buffer = new Uint8Array(want)
    const { bytesRead } = await handle.read(buffer, 0, want, position)
    if (bytesRead === 0) {
      eof = true
      break
    }
    chunks.push(buffer.subarray(0, bytesRead))
    total += bytesRead
    position += bytesRead
  }
  if (!eof) eof = position >= Number((await handle.stat({ bigint: true })).size)
  const bytes = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  return { bytes, eof }
}
