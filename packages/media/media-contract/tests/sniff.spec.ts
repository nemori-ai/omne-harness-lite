import { expect, it } from 'vitest'
import { matchesMediaType, modalityOf, mp3Facts } from '@omne-harness/media-contract'

const bytes = (...parts: readonly (number | string)[]): Uint8Array =>
  new Uint8Array(
    parts.flatMap(part =>
      typeof part === 'string' ? [...part].map(c => c.charCodeAt(0)) : [part],
    ),
  )

const MP4 = bytes(0x00, 0x00, 0x00, 0x18, 'ftyp', 'isom')

it('takes a declared type with a signature only when the detected type is the same', () => {
  expect(matchesMediaType('video/mp4', MP4, 'video/mp4')).toBe(true)
  expect(matchesMediaType('video/mp4', MP4, 'video/quicktime')).toBe(false)
  expect(matchesMediaType('video/mp4', MP4, null)).toBe(false)
  expect(matchesMediaType('image/gif', MP4, 'image/gif')).toBe(true)
})

it('takes text by strict UTF-8 whatever was detected, and bytes of no type always', () => {
  expect(matchesMediaType('text/plain', bytes('plain'), null)).toBe(true)
  expect(matchesMediaType('text/plain', bytes(0xff, 0xfe), null)).toBe(false)
  expect(matchesMediaType('application/json', bytes('{'), null)).toBe(false)
  expect(matchesMediaType('application/octet-stream', MP4, 'video/mp4')).toBe(true)
})

it('puts video on its own modality', () => {
  expect(modalityOf('video/mp4')).toBe('video')
  expect(modalityOf('image/png')).toBe('image')
  expect(modalityOf('audio/mpeg')).toBe('voice')
  expect(modalityOf('application/pdf')).toBe('file')
})

it('measures an mp3 by its first frame, after skipping a tag', () => {
  const frame = bytes(0xff, 0xfb, 0x90, 0x64, ...Array.from<number>({ length: 15_996 }).fill(0))
  expect(mp3Facts(frame)).toEqual({ durationMs: 1000, sampleRate: 44_100, channels: 2 })
  const tagged = bytes('ID3', 0x04, 0x00, 0x00, 0, 0, 0, 0, ...frame)
  expect(mp3Facts(tagged)).toEqual({ durationMs: 1000, sampleRate: 44_100, channels: 2 })
  const mono = bytes(0xff, 0xfb, 0x90, 0xc4, ...Array.from<number>({ length: 15_996 }).fill(0))
  expect(mp3Facts(mono)).toMatchObject({ channels: 1 })
  expect(mp3Facts(bytes(0xff, 0xfb))).toBeNull()
  expect(mp3Facts(bytes('RIFF', 0, 0, 0, 0, 'WAVE'))).toBeNull()
})

it('measures an MPEG-2 Layer III frame by its own rate and bitrate tables', () => {
  const frame = bytes(0xff, 0xf3, 0x84, 0xc4, ...Array.from<number>({ length: 7_996 }).fill(0))
  expect(mp3Facts(frame)).toEqual({ durationMs: 1000, sampleRate: 24_000, channels: 1 })
  const quarter = bytes(0xff, 0xe3, 0x84, 0xc4, ...Array.from<number>({ length: 7_996 }).fill(0))
  expect(mp3Facts(quarter)).toEqual({ durationMs: 1000, sampleRate: 12_000, channels: 1 })
  expect(mp3Facts(bytes(0xff, 0xeb, 0x84, 0xc4))).toBeNull()
})

it('counts the frames an Info or Xing frame names instead of the size of the file', () => {
  const head = (tag: string, flags: number) =>
    bytes(
      0xff,
      0xfb,
      0x50,
      0x00,
      ...Array.from<number>({ length: 32 }).fill(0),
      tag,
      0,
      0,
      0,
      flags,
    )
  const counted = (tag: string, flags: number) =>
    bytes(...head(tag, flags), 0, 0, 0, 193, ...Array.from<number>({ length: 80_000 }).fill(0))
  expect(mp3Facts(counted('Info', 0x0f))).toEqual({
    durationMs: 5042,
    sampleRate: 44_100,
    channels: 2,
  })
  expect(mp3Facts(counted('Xing', 0x01))).toMatchObject({ durationMs: 5042 })
  expect(mp3Facts(counted('Xing', 0x0e))).toMatchObject({ durationMs: 10_006 })
})
