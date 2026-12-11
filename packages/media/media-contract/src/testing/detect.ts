type Signature = Readonly<{
  mediaType: string
  offset: number
  bytes: readonly number[]
  also?: Readonly<{ offset: number; bytes: readonly number[] }>
}>

const ascii = (text: string): number[] => Array.from(text, character => character.charCodeAt(0))

const SIGNATURES: readonly Signature[] = [
  { mediaType: 'image/png', offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mediaType: 'image/jpeg', offset: 0, bytes: [0xff, 0xd8, 0xff] },
  { mediaType: 'image/gif', offset: 0, bytes: ascii('GIF8') },
  {
    mediaType: 'image/webp',
    offset: 0,
    bytes: ascii('RIFF'),
    also: { offset: 8, bytes: ascii('WEBP') },
  },
  {
    mediaType: 'audio/wav',
    offset: 0,
    bytes: ascii('RIFF'),
    also: { offset: 8, bytes: ascii('WAVE') },
  },
  { mediaType: 'video/mp4', offset: 4, bytes: ascii('ftyp') },
  { mediaType: 'audio/mpeg', offset: 0, bytes: ascii('ID3') },
  { mediaType: 'audio/mpeg', offset: 0, bytes: [0xff, 0xfb] },
  { mediaType: 'application/pdf', offset: 0, bytes: ascii('%PDF-') },
  { mediaType: 'application/zip', offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04] },
]

const at = (head: Uint8Array, offset: number, bytes: readonly number[]): boolean =>
  bytes.every((byte, index) => head[offset + index] === byte)

/** A stand-in for the detector of media: it knows a few types by the first bytes alone, so a test can use short stand-in bytes. */
export async function detectBySignature(bytes: Uint8Array): Promise<string | null> {
  for (const signature of SIGNATURES) {
    if (!at(bytes, signature.offset, signature.bytes)) continue
    if (signature.also && !at(bytes, signature.also.offset, signature.also.bytes)) continue
    return signature.mediaType
  }
  return null
}
