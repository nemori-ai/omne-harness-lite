import { expect, it } from 'vitest'
import {
  KNOWN_MEDIA_TYPES,
  matchesMediaType,
  modalityOf,
  sniffMediaType,
} from '@omne-harness/media-contract'

const bytes = (...parts: readonly (number | string)[]): Uint8Array =>
  new Uint8Array(
    parts.flatMap(part =>
      typeof part === 'string' ? [...part].map(c => c.charCodeAt(0)) : [part],
    ),
  )

/** An mp4 has its brand right after the box length: bytes 4 to 8 read `ftyp`. */
const MP4 = bytes(0x00, 0x00, 0x00, 0x18, 'ftyp', 'isom')

it('names video/mp4 by its first bytes', () => {
  expect(sniffMediaType(MP4)).toBe('video/mp4')
  expect(KNOWN_MEDIA_TYPES).toContain('video/mp4')
})

it('takes the declared type only when the bytes agree with it', () => {
  expect(matchesMediaType('video/mp4', MP4)).toBe(true)
  expect(matchesMediaType('video/mp4', bytes(0x89, 0x50, 0x4e, 0x47))).toBe(false)
})

it('does not read a short head as a video', () => {
  expect(sniffMediaType(bytes(0x00, 0x00))).toBeNull()
})

it('puts video on its own modality', () => {
  expect(modalityOf('video/mp4')).toBe('video')
  expect(modalityOf('image/png')).toBe('image')
  expect(modalityOf('audio/mpeg')).toBe('voice')
  expect(modalityOf('application/pdf')).toBe('file')
})
