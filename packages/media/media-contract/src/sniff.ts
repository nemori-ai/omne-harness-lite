import { OFFICE_MEDIA_TYPES, officePackageMatches } from './office.ts'
import type { Modality } from './values.ts'

type Signature = Readonly<{
  mediaType: string
  offset: number
  bytes: readonly number[]
  /** Bits compared instead of whole bytes, and the shortest head the signature can be read from. */
  masks?: readonly number[]
  minLength?: number
  also?: Readonly<{ offset: number; bytes: readonly number[] }>
}>

const ascii = (text: string): number[] => Array.from(text, character => character.charCodeAt(0))

const SIGNATURES: readonly Signature[] = [
  { mediaType: 'image/png', offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mediaType: 'image/jpeg', offset: 0, bytes: [0xff, 0xd8, 0xff] },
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
  { mediaType: 'audio/mpeg', offset: 0, bytes: ascii('ID3'), minLength: 10 },
  { mediaType: 'audio/mpeg', offset: 0, bytes: [0xff, 0xe0], masks: [0xff, 0xe0], minLength: 4 },
  { mediaType: 'application/pdf', offset: 0, bytes: ascii('%PDF-') },
]

function at(
  head: Uint8Array,
  offset: number,
  bytes: readonly number[],
  masks: readonly number[] = [],
): boolean {
  return bytes.every((byte, index) => (head[offset + index]! & (masks[index] ?? 0xff)) === byte)
}

/** The media types this group takes in. A type outside it is refused before any byte. */
const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/html', 'text/csv', 'application/json']
export const KNOWN_MEDIA_TYPES: readonly string[] = [
  ...SIGNATURES.map(item => item.mediaType),
  ...TEXT_TYPES,
  ...OFFICE_MEDIA_TYPES,
  'application/octet-stream',
]

export function matchesMediaType(mediaType: string, bytes: Uint8Array): boolean {
  if (OFFICE_MEDIA_TYPES.includes(mediaType)) return officePackageMatches(mediaType, bytes)
  if (mediaType === 'application/octet-stream') return true
  if (!TEXT_TYPES.includes(mediaType)) return sniffMediaType(bytes) === mediaType
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (mediaType === 'application/json') JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** The media type the first bytes show, or null when they show none of the known types. */
export function sniffMediaType(head: Uint8Array): string | null {
  for (const signature of SIGNATURES) {
    if (head.length < (signature.minLength ?? signature.offset + signature.bytes.length)) continue
    if (!at(head, signature.offset, signature.bytes, signature.masks ?? [])) continue
    if (signature.also && !at(head, signature.also.offset, signature.also.bytes)) continue
    return signature.mediaType
  }
  return null
}

export function modalityOf(mediaType: string): Modality {
  if (mediaType.startsWith('image/')) return 'image'
  if (mediaType.startsWith('video/')) return 'video'
  if (mediaType.startsWith('audio/')) return 'voice'
  return 'file'
}

const KEY = /^[0-9a-f]{32}$/

/** Keys are made by the core: opaque, never derived from the content. */
export function isMediaKey(key: string): boolean {
  return KEY.test(key)
}

export function digestText(hex: string): string {
  return `sha256:${hex}`
}

/** The facts of a PCM WAV from its header, or null when the header is not one. */
export function wavFacts(
  bytes: Uint8Array,
): { durationMs: number; sampleRate: number; channels: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (offset: number): string => String.fromCharCode(...bytes.subarray(offset, offset + 4))
  let format: { sampleRate: number; channels: number; byteRate: number } | null = null
  for (let offset = 12; offset + 8 <= bytes.byteLength;) {
    const size = view.getUint32(offset + 4, true)
    if (tag(offset) === 'fmt ' && offset + 20 <= bytes.byteLength)
      format = {
        channels: view.getUint16(offset + 10, true),
        sampleRate: view.getUint32(offset + 12, true),
        byteRate: view.getUint32(offset + 16, true),
      }
    if (tag(offset) === 'data' && format !== null && format.byteRate > 0) {
      const audible = Math.min(size, bytes.byteLength - offset - 8)
      const { sampleRate, channels } = format
      return { durationMs: Math.round((audible * 1000) / format.byteRate), sampleRate, channels }
    }
    offset += 8 + size + (size % 2)
  }
  return null
}

const MPEG1_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const MPEG2_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
const MPEG_RATES: Readonly<Partial<Record<number, readonly number[]>>> = {
  3: [44_100, 48_000, 32_000],
  2: [22_050, 24_000, 16_000],
  0: [11_025, 12_000, 8_000],
}

function infoFrames(bytes: Uint8Array, at: number): number | null {
  if (at + 12 > bytes.length) return null
  const tag = String.fromCharCode(...bytes.subarray(at, at + 4))
  if (tag !== 'Xing' && tag !== 'Info') return null
  const view = new DataView(bytes.buffer, bytes.byteOffset + at + 4, 8)
  return (view.getUint32(0) & 0x01) === 0x01 ? view.getUint32(4) : null
}

/** The facts of an MPEG Layer III file: an ID3v2 tag is skipped, the first frame gives the rate, and an Info or Xing frame the length. */
export function mp3Facts(
  bytes: Uint8Array,
): { durationMs: number; sampleRate: number; channels: number } | null {
  let start = 0
  if (bytes.length >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const size =
      ((bytes[6]! & 0x7f) << 21) |
      ((bytes[7]! & 0x7f) << 14) |
      ((bytes[8]! & 0x7f) << 7) |
      (bytes[9]! & 0x7f)
    start = 10 + size + ((bytes[5]! & 0x10) === 0x10 ? 10 : 0)
  }
  if (start + 4 > bytes.length) return null
  if (bytes[start] !== 0xff || (bytes[start + 1]! & 0xe0) !== 0xe0) return null
  const bits = bytes.subarray(start, start + 4)
  const version = (bits[1]! >> 3) & 0x03
  const rates = MPEG_RATES[version]
  if (rates === undefined || ((bits[1]! >> 1) & 0x03) !== 0x01) return null
  const mpeg1 = version === 3
  const bitrate = (mpeg1 ? MPEG1_BITRATES : MPEG2_BITRATES)[(bits[2]! >> 4) & 0x0f]
  const sampleRate = rates[(bits[2]! >> 2) & 0x03]
  if (bitrate === undefined || bitrate === 0 || sampleRate === undefined) return null
  const mono = (bits[3]! & 0xc0) === 0xc0
  const sideInfo = mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17
  const frames = infoFrames(bytes, start + 4 + sideInfo)
  const durationMs =
    frames === null
      ? Math.round(((bytes.length - start) * 8) / bitrate)
      : Math.round((frames * (mpeg1 ? 1152 : 576) * 1000) / sampleRate)
  return { durationMs, sampleRate, channels: mono ? 1 : 2 }
}
