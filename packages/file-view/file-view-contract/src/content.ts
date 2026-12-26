/** Text when the bytes are UTF-8, a byte order mark included; the bytes as they are when they are not. */
export type FileContent = string | Uint8Array

export function contentOf(bytes: Uint8Array): FileContent {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return bytes
  }
}

/** Of a long file, this much of the beginning tells whether it is text. */
export const SNIFFED_BYTES = 64 * 1024

/** UTF-8 with no NUL in it. `isCut`: the end may cut a character in two, which is no fault of the file. */
export function bytesAreText(bytes: Uint8Array, isCut: boolean): boolean {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: isCut })
    return !text.includes('\u0000')
  } catch {
    return false
  }
}

export const bytesOf = (content: FileContent): Uint8Array =>
  typeof content === 'string' ? new TextEncoder().encode(content) : content

export async function digestOf(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
  return `sha256:${[...digest].map(byte => byte.toString(16).padStart(2, '0')).join('')}`
}

export function sameContent(one: FileContent, other: FileContent): boolean {
  if (typeof one === 'string' || typeof other === 'string') return one === other
  return one.byteLength === other.byteLength && one.every((byte, at) => byte === other[at])
}
