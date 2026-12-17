import { writeJsonText } from '@omne-harness/json-text'
import type { GenerationModelRequest, Supplier } from '@omne-harness/model-contract'
import type { ModelMediaLimits } from '@omne-harness/model-contract/provider'
import { expect, it } from 'vitest'
import type { PiMediaReader } from '../src/config.ts'
import { recordAdoption, recordProvider } from '../src/family-table.ts'
import type { GenerationRecordData } from '../src/images/record.ts'
import { bindGeneration, uploadToken } from '../src/images/binding.ts'
import { isLiveSend, sendOf } from '../src/send.ts'
import type { PiModelRecordHead } from '../src/family-table.ts'
import { LIMITS, REQUEST } from './support/test-family.ts'

const MODEL = 'lab/remix'
const media = (modality: 'image' | 'voice' | 'video', max: string) =>
  ({ kind: 'media', modality, max, maxBytes: '1048576' }) as const
const RECORD: PiModelRecordHead & GenerationRecordData = {
  name: MODEL,
  revision: '1',
  route: { provider: 'openrouter', model: MODEL },
  status: 'current',
  generation: {
    output: 'video',
    maxProducts: '1',
    parameters: [
      { name: 'prompt', required: true, value: { kind: 'text', maxLength: '100' } },
      { name: 'images', required: false, value: media('image', '2') },
      { name: 'firstFrame', required: false, value: media('image', '1') },
      { name: 'videos', required: false, value: media('video', '1') },
      { name: 'audios', required: false, value: media('voice', '3') },
    ],
    wire: {
      prompt: { field: 'prompt' },
      images: { field: 'input_references', media: { mediaTypes: ['image/png'] } },
      firstFrame: {
        field: 'frame_images',
        media: { mediaTypes: ['image/png'], frame: 'first_frame' },
      },
      videos: {
        field: 'video_url',
        media: { mediaTypes: ['video/mp4'], entry: 'address', single: true },
      },
      audios: {
        field: 'input_references',
        media: { mediaTypes: ['audio/mpeg'], entry: 'audio_url' },
      },
    },
  },
}
const SPEECH: PiModelRecordHead & GenerationRecordData = {
  name: 'lab/voice',
  revision: '1',
  route: { provider: 'openrouter', model: 'lab/voice' },
  status: 'current',
  generation: {
    output: 'voice',
    maxProducts: '1',
    parameters: [
      { name: 'text', required: true, value: { kind: 'text', maxLength: '100' } },
      { name: 'audios', required: false, value: media('voice', '3') },
      { name: 'videos', required: false, value: media('video', '1') },
    ],
    wire: {
      text: { field: 'input' },
      audios: {
        field: 'input_references',
        media: { mediaTypes: ['audio/mpeg'], entry: 'input_audio' },
      },
      videos: {
        field: 'input_references',
        media: { mediaTypes: ['video/mp4'], entry: 'video_url' },
      },
    },
  },
}

const ref = (key: string, mediaType: string) => ({
  storage: 'media',
  key,
  mediaType,
  bytes: '9',
  digest: `sha256:${key.padEnd(64, '0')}`,
})
const data = (key: string, mediaType: string) =>
  `data:${mediaType};base64,${Buffer.from(`bytes of ${key}`).toString('base64')}`

function sendFor(
  record: PiModelRecordHead & GenerationRecordData,
  parameters: GenerationModelRequest['parameters'],
) {
  const supplier: Supplier = {
    adoption: recordAdoption('test-entries', record),
    provider: recordProvider(record),
    model: record.route.model,
    credential: { layer: 'official' },
  }
  const request: GenerationModelRequest = {
    kind: 'generation',
    profile: REQUEST.profile,
    suppliers: [supplier],
    fallback: false,
    retryPolicy: REQUEST.retryPolicy,
    parameters,
    deadline: '2026-12-16T06:00:00.000Z',
    source: REQUEST.source,
  }
  const endpoint = record.generation.output === 'voice' ? 'speech' : 'videos'
  const paired = sendOf(bindGeneration('test-entries', record, supplier, endpoint), request, 0, {
    maxDecisionBytes: undefined,
    maxProductBytes: 1_048_576,
    json: LIMITS.json,
  })
  if (!('ok' in paired) || isLiveSend(paired.ok)) throw new Error(JSON.stringify(paired))
  return paired.ok
}

function reading(asked: ModelMediaLimits[]): PiMediaReader {
  return async (reference, limits) => {
    asked.push(limits)
    const bytes = new TextEncoder().encode(`bytes of ${reference.key}`)
    const measurement = {
      reference,
      bytes: String(bytes.byteLength),
      mediaType: reference.mediaType,
      kind: 'file' as const,
    }
    return { ok: { mediaType: reference.mediaType, bytes, measurement } }
  }
}

async function bodyOf(
  record: PiModelRecordHead & GenerationRecordData,
  parameters: GenerationModelRequest['parameters'],
  asked: ModelMediaLimits[] = [],
) {
  const send = sendFor(record, parameters)
  const read = await send.media(reading(asked), new AbortController().signal)
  if (!('ok' in read)) throw new Error(JSON.stringify(read))
  const encoded = send.encode(read.ok, [])
  if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded))
  return JSON.parse(writeJsonText(encoded.ok.body)) as Record<string, unknown>
}

it('writes each medium as the entry its record names: an image, a frame, an audio address and a bare video address', async () => {
  const body = await bodyOf(RECORD, [
    { name: 'audios', value: [ref('a1', 'audio/mpeg')] },
    { name: 'firstFrame', value: [ref('f1', 'image/png')] },
    { name: 'images', value: [ref('i1', 'image/png'), ref('i2', 'image/png')] },
    { name: 'prompt', value: 'remix' },
    { name: 'videos', value: [ref('v1', 'video/mp4')] },
  ])
  expect(body).toEqual({
    model: MODEL,
    prompt: 'remix',
    frame_images: [
      {
        type: 'image_url',
        image_url: { url: data('f1', 'image/png') },
        frame_type: 'first_frame',
      },
    ],
    input_references: [
      { type: 'audio_url', audio_url: { url: data('a1', 'audio/mpeg') } },
      { type: 'image_url', image_url: { url: data('i1', 'image/png') } },
      { type: 'image_url', image_url: { url: data('i2', 'image/png') } },
    ],
    video_url: data('v1', 'video/mp4'),
  })
})

it('writes an audio part with its data and a video entry of its own kind into one list, in the order given', async () => {
  const body = await bodyOf(SPEECH, [
    { name: 'audios', value: [ref('a1', 'audio/mpeg'), ref('a2', 'audio/mpeg')] },
    { name: 'text', value: 'read this' },
    { name: 'videos', value: [ref('v1', 'video/mp4')] },
  ])
  expect(body).toEqual({
    model: 'lab/voice',
    input: 'read this',
    input_references: [
      { type: 'input_audio', input_audio: { data: data('a1', 'audio/mpeg') } },
      { type: 'input_audio', input_audio: { data: data('a2', 'audio/mpeg') } },
      { type: 'video_url', video_url: { url: data('v1', 'video/mp4') } },
    ],
  })
})

it('asks media for an image within the image edge, and for a recording or a video as it is, by bytes alone', async () => {
  const asked: ModelMediaLimits[] = []
  await bodyOf(
    RECORD,
    [
      { name: 'audios', value: [ref('a1', 'audio/mpeg')] },
      { name: 'images', value: [ref('i1', 'image/png')] },
      { name: 'prompt', value: 'remix' },
      { name: 'videos', value: [ref('v1', 'video/mp4')] },
    ],
    asked,
  )
  expect(asked).toEqual([
    { mediaTypes: ['audio/mpeg'], maxBytes: 1_048_576, image: null },
    { mediaTypes: ['image/png'], maxBytes: 1_048_576, image: { maxWidth: 2000, maxHeight: 2000 } },
    { mediaTypes: ['video/mp4'], maxBytes: 1_048_576, image: null },
  ])
})

const UPLOADED: PiModelRecordHead & GenerationRecordData = {
  ...RECORD,
  name: 'lab/remix-store',
  route: { provider: 'fal', model: 'lab/remix-store' },
  generation: {
    ...RECORD.generation,
    wire: {
      ...RECORD.generation.wire,
      videos: {
        field: 'video_url',
        media: { mediaTypes: ['video/mp4'], entry: 'address', single: true, delivery: 'upload' },
      },
      audios: {
        field: 'audio_urls',
        media: { mediaTypes: ['audio/mpeg'], entry: 'address', delivery: 'upload' },
      },
    },
  },
}

it('names the media to upload once each, in the order given, with the deadline; a record that uploads none names nothing', async () => {
  const video = ref('v1', 'video/mp4')
  const song = ref('a1', 'audio/mpeg')
  const send = sendFor(UPLOADED, [
    { name: 'prompt', value: 'remix' },
    { name: 'videos', value: [video] },
    { name: 'audios', value: [song, ref('a2', 'audio/mpeg'), song] },
    { name: 'images', value: [ref('i1', 'image/png')] },
  ])
  expect(send.uploads).toEqual({
    media: [video, song, ref('a2', 'audio/mpeg')],
    deadline: '2026-12-16T06:00:00.000Z',
  })
  expect(sendFor(UPLOADED, [{ name: 'prompt', value: 'remix' }]).uploads).toEqual({
    media: [],
    deadline: '2026-12-16T06:00:00.000Z',
  })
  expect(
    sendFor(RECORD, [
      { name: 'prompt', value: 'remix' },
      { name: 'videos', value: [video] },
    ]),
  ).not.toHaveProperty('uploads')
})

it('writes the place of each medium to upload where its address will stand, and the bytes of the others', async () => {
  const body = await bodyOf(UPLOADED, [
    { name: 'prompt', value: 'remix' },
    { name: 'videos', value: [ref('v1', 'video/mp4')] },
    { name: 'audios', value: [ref('a1', 'audio/mpeg'), ref('a2', 'audio/mpeg')] },
    { name: 'images', value: [ref('i1', 'image/png')] },
  ])
  expect(body).toEqual({
    model: 'lab/remix-store',
    prompt: 'remix',
    video_url: uploadToken(ref('v1', 'video/mp4')),
    audio_urls: [uploadToken(ref('a1', 'audio/mpeg')), uploadToken(ref('a2', 'audio/mpeg'))],
    input_references: [{ type: 'image_url', image_url: { url: data('i1', 'image/png') } }],
  })
  expect(uploadToken(ref('v1', 'video/mp4'))).toMatch(/^omne-upload:[0-9a-f]{64}$/u)
  expect(uploadToken(ref('v1', 'video/mp4'))).not.toBe(uploadToken(ref('v2', 'video/mp4')))
})
