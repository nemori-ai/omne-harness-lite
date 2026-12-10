import { OFFICE_MEDIA_TYPES, officePackageMatches } from './office.ts'
import type { Modality } from './values.ts'

const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/html', 'text/csv', 'application/json']

/** The media types this group takes in: a name, or every subtype of a family. A type outside it is refused before any byte. */
export const ACCEPTED_MEDIA_TYPES: readonly string[] = [
  'image/*',
  'video/*',
  'audio/wav',
  'audio/mpeg',
  'application/pdf',
  ...TEXT_TYPES,
  ...OFFICE_MEDIA_TYPES,
  'application/octet-stream',
]

/** The pictures whose width and height are read when they come in; another picture is kept unmeasured. */
export const MEASURED_IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp']

const WELL_FORMED = /^[a-z]+\/[a-z0-9][a-z0-9.+-]*$/

export function acceptsMediaType(mediaType: string): boolean {
  if (!WELL_FORMED.test(mediaType)) return false
  return ACCEPTED_MEDIA_TYPES.some(accepted =>
    accepted.endsWith('/*') ? mediaType.startsWith(accepted.slice(0, -1)) : accepted === mediaType,
  )
}

/** Whether bytes are what a media type says. `detected` is the type their signature shows, or null when they show none. */
export function matchesMediaType(
  mediaType: string,
  bytes: Uint8Array,
  detected: string | null,
): boolean {
  if (OFFICE_MEDIA_TYPES.includes(mediaType)) return officePackageMatches(mediaType, bytes)
  if (mediaType === 'application/octet-stream') return true
  if (!TEXT_TYPES.includes(mediaType)) return detected === mediaType
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (mediaType === 'application/json') JSON.parse(text)
    return true
  } catch {
    return false
  }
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
