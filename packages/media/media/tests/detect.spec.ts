import { expect, it } from 'vitest'
import { detectMediaType } from '../src/detect.ts'

const bytes = (...parts: readonly (number | string)[]): Uint8Array =>
  new Uint8Array(
    parts.flatMap(part =>
      typeof part === 'string' ? [...part].map(c => c.charCodeAt(0)) : [part],
    ),
  )
const box = (brand: string, ...compatible: string[]) =>
  bytes(0, 0, 0, 0x18, 'ftyp', brand, 0, 0, 2, 0, ...compatible)

it.each([
  ['video/mp4', box('isom', 'isomiso2')],
  ['video/quicktime', box('qt  ', 'qt  ')],
  [
    'video/webm',
    bytes(
      0x1a,
      0x45,
      0xdf,
      0xa3,
      0x9f,
      0x42,
      0x86,
      0x81,
      1,
      0x42,
      0xf7,
      0x81,
      1,
      0x42,
      0x82,
      0x84,
      'webm',
    ),
  ],
  ['image/jpeg', bytes(0xff, 0xd8, 0xff)],
  ['image/gif', bytes('GIF89a', 1, 0, 1, 0)],
  ['image/webp', bytes('RIFF', 0, 0, 0, 0, 'WEBP')],
  ['audio/wav', bytes('RIFF', 0, 0, 0, 0, 'WAVE')],
  ['audio/mpeg', bytes(0xff, 0xfb, 0x90, 0x00)],
  ['application/pdf', bytes('%PDF-1.7')],
])('names %s by its signature', async (mediaType, head) => {
  expect(await detectMediaType(head)).toBe(mediaType)
})

it('tells an audio and a picture in the box of an mp4 from a video', async () => {
  expect(await detectMediaType(box('M4A ', 'isomiso2'))).toBe('audio/x-m4a')
  expect(await detectMediaType(box('heic', 'mif1heic'))).toBe('image/heic')
})

it('shows no type for text, for too few bytes and for none', async () => {
  expect(await detectMediaType(bytes('plain words'))).toBeNull()
  expect(await detectMediaType(bytes(0, 0, 0, 0x18, 'ftyp'))).toBeNull()
  expect(await detectMediaType(new Uint8Array())).toBeNull()
})
