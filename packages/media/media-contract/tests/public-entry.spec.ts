import { expect, it } from 'vitest'
import {
  ACCEPTED_MEDIA_TYPES,
  acceptsMediaType,
  digestText,
  isMediaKey,
  modalityOf,
  wavFacts,
} from '@omne-harness/media-contract'

const rootEntry = await import('@omne-harness/media-contract')

const ascii = (text: string): number[] => Array.from(text, character => character.charCodeAt(0))

it('exports the pure functions of the contract', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'ACCEPTED_MEDIA_TYPES',
    'CONVERTER_CHOICES_FORMAT',
    'CONVERTER_KIND_FACT',
    'MEASURED_IMAGE_TYPES',
    'OFFICE_MEDIA_TYPES',
    'REPRESENTATION_OWNER',
    'acceptsMediaType',
    'contentCheck',
    'declarationProblem',
    'definitionNamesOf',
    'digestText',
    'engineAccepts',
    'holdEngine',
    'isDefinitionName',
    'isEngineName',
    'isInconvertibleReason',
    'isMediaKey',
    'matchesMediaType',
    'modalityOf',
    'mp3Facts',
    'officePackageMatchesAt',
    'representationHolder',
    'wavFacts',
  ])
})

it.each([
  'image/png',
  'image/gif',
  'image/heic',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'audio/wav',
  'audio/mpeg',
  'application/pdf',
  'text/markdown',
  'application/octet-stream',
])('takes in %s', mediaType => {
  expect(acceptsMediaType(mediaType)).toBe(true)
})

it.each([
  'audio/x-m4a',
  'application/zip',
  'image/',
  'image/*',
  'video/../x',
  'Image/PNG',
  'image',
])('does not take in %s', mediaType => {
  expect(acceptsMediaType(mediaType)).toBe(false)
})

it('names whole families of pictures and videos, and each audio by name', () => {
  expect(ACCEPTED_MEDIA_TYPES).toContain('image/*')
  expect(ACCEPTED_MEDIA_TYPES).toContain('video/*')
  expect(ACCEPTED_MEDIA_TYPES).not.toContain('audio/*')
})

it('puts a media type in its modality', () => {
  expect(modalityOf('image/webp')).toBe('image')
  expect(modalityOf('audio/wav')).toBe('voice')
  expect(modalityOf('application/pdf')).toBe('file')
})

it('takes only the keys the core makes, and writes a digest with its algorithm', () => {
  expect(isMediaKey('0123456789abcdef0123456789abcdef')).toBe(true)
  for (const key of ['', 'abc', 'A'.repeat(32), `${'a'.repeat(31)}/`, 'a'.repeat(33)])
    expect(isMediaKey(key), key).toBe(false)
  expect(digestText('ab12')).toBe('sha256:ab12')
})

function wav(
  sampleRate: number,
  channels: number,
  seconds: number,
  extraChunk = false,
): Uint8Array {
  const data = sampleRate * channels * 2 * seconds
  const extra = extraChunk ? 12 : 0
  const bytes = new Uint8Array(44 + extra + data)
  const view = new DataView(bytes.buffer)
  const put = (offset: number, text: string) => bytes.set(ascii(text), offset)
  put(0, 'RIFF')
  view.setUint32(4, 36 + extra + data, true)
  put(8, 'WAVE')
  put(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  if (extraChunk) {
    put(36, 'LIST')
    view.setUint32(40, 3, true)
  }
  put(36 + extra, 'data')
  view.setUint32(40 + extra, data, true)
  return bytes
}

it('reads the duration, rate and channels of a PCM WAV, past a chunk of odd size', () => {
  expect(wavFacts(wav(16000, 1, 2))).toEqual({ durationMs: 2000, sampleRate: 16000, channels: 1 })
  expect(wavFacts(wav(44100, 2, 1, true))).toEqual({
    durationMs: 1000,
    sampleRate: 44100,
    channels: 2,
  })
})

it('reads no facts from a WAV without a format or a data chunk', () => {
  expect(wavFacts(wav(16000, 1, 1).subarray(0, 36))).toBeNull()
  expect(wavFacts(new Uint8Array(12))).toBeNull()
})

it('takes an uploaded header that lies as no facts, and a cut recording at what is there', () => {
  expect(wavFacts(wav(16000, 1, 1).subarray(0, 30))).toBeNull()
  const noRate = wav(16000, 1, 1)
  new DataView(noRate.buffer).setUint32(28, 0, true)
  expect(wavFacts(noRate)).toBeNull()
  const cut = wav(16000, 1, 2).slice(0, 44 + 16000)
  expect(wavFacts(cut)).toEqual({ durationMs: 500, sampleRate: 16000, channels: 1 })
})
