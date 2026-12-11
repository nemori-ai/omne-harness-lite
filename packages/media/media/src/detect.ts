import { fileTypeFromBuffer } from 'file-type'

/** The detector of media over `file-type`. Bytes it cannot read show no type. */
export async function detectMediaType(bytes: Uint8Array): Promise<string | null> {
  try {
    return (await fileTypeFromBuffer(bytes))?.mime ?? null
  } catch {
    return null
  }
}
