import { generationBody } from '@omne-harness/pi-ai-transport/testing'
import { expect, it } from 'vitest'
import * as root from '../src/index.ts'
import {
  STUDIOS_IMAGES_OWNER,
  STUDIOS_SPEECH_RECORDS,
  STUDIOS_VIDEOS_RECORDS,
  createStudiosFamilies,
  officialStudiosProfiles,
} from '../src/index.ts'

const retryPolicy = { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) }

it('exports the families, their records and their official profiles, and nothing else', () => {
  expect(Object.keys(root).toSorted()).toEqual([
    'STUDIOS_GUIDES',
    'STUDIOS_IMAGES_OWNER',
    'STUDIOS_IMAGES_RECORDS',
    'STUDIOS_SPEECH_OWNER',
    'STUDIOS_SPEECH_RECORDS',
    'STUDIOS_VIDEOS_OWNER',
    'STUDIOS_VIDEOS_RECORDS',
    'createStudiosFamilies',
    'officialStudiosProfiles',
  ])
})

it('publishes one current profile per model through openrouter, with what each takes in and gives', () => {
  const profiles = officialStudiosProfiles({ retryPolicy })
  expect(
    profiles.map(profile => [profile.suppliers[0].model, profile.input, profile.output]),
  ).toEqual([
    ['meta/muse-image-2', ['text', 'image'], ['image']],
    ['black-forest-labs/flux-3-1-video', ['text', 'image'], ['video']],
    ['meta/muse-video-2', ['text', 'image', 'voice', 'video'], ['video']],
    ['heygen/heygen-avatar-6', ['text', 'image', 'voice'], ['video']],
    ['heygen/heygen-avatar-6-turbo', ['text', 'image', 'voice'], ['video']],
    ['stepfun/stepaudio-3-tts', ['text'], ['voice']],
    ['assemblyai/assemblyai-tts-1-1', ['text'], ['voice']],
    ['fish-audio/s3-pro', ['text', 'voice'], ['voice']],
  ])
  expect(profiles.every(profile => profile.suppliers[0].provider === 'openrouter')).toBe(true)
  expect(profiles[0]?.suppliers[0].adoption.owner).toBe(STUDIOS_IMAGES_OWNER)
  expect(createStudiosFamilies()).toHaveLength(3)
})

it('fixes a voice only where the upstream requires one, and never offers sound off to a model that always makes it', () => {
  expect(STUDIOS_SPEECH_RECORDS.map(record => record.generation.fixed)).toEqual([
    { voice: 'lively-girl', response_format: 'mp3' },
    { response_format: 'mp3' },
    { response_format: 'mp3' },
  ])
  const flux = STUDIOS_VIDEOS_RECORDS[0]
  expect(flux?.generation.parameters.map(each => each.name)).not.toContain('audio')
})

it('asks for the photo and the recording of an avatar, and writes the recording as an audio entry', () => {
  const avatars = STUDIOS_VIDEOS_RECORDS.filter(record => record.name.startsWith('heygen/'))
  expect(avatars).toHaveLength(2)
  for (const record of avatars) {
    const required = record.generation.parameters.filter(each => each.required)
    expect(required.map(each => each.name)).toEqual(['images', 'audios'])
    expect(record.generation.wire.audios?.media?.entry).toBe('audio_url')
  }
})

const [images, videos] = createStudiosFamilies()
if (images === undefined || videos === undefined) throw new Error('absent')

it('asks Muse Image for several pictures in one whole answer, from the pictures given', async () => {
  const asked = { prompt: 'x', count: 2, images: 1, aspectRatio: '2.35:1', resolution: '512' }
  expect(await generationBody(images, 'meta/muse-image-2', asked)).toEqual({
    model: 'meta/muse-image-2',
    prompt: 'x',
    n: 2,
    aspect_ratio: '2.35:1',
    resolution: '512',
    input_references: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }],
  })
})

it('writes what a Muse film is made of in one list: pictures, films and recordings', async () => {
  const asked = { prompt: 'x', durationSeconds: 4, images: 1, videos: 1, audios: 1 }
  expect(await generationBody(videos, 'meta/muse-video-2', asked)).toEqual({
    model: 'meta/muse-video-2',
    prompt: 'x',
    duration: 4,
    input_references: [
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
      { type: 'video_url', video_url: { url: 'data:video/mp4;base64,AAAA' } },
      { type: 'audio_url', audio_url: { url: 'data:audio/mpeg;base64,AAAA' } },
    ],
  })
})

it.each([
  ['changes', {}, 'edit'],
  ['goes on from', { 'x-task': 'extend' }, 'extend'],
])('%s the film given to Muse Video', async (_, more, task) => {
  const asked = { prompt: 'x', durationSeconds: 4, sourceVideo: 1, ...more }
  expect(await generationBody(videos, 'meta/muse-video-2', asked)).toEqual({
    model: 'meta/muse-video-2',
    prompt: 'x',
    duration: 4,
    task,
    input_references: [{ type: 'video_url', video_url: { url: 'data:video/mp4;base64,AAAA' } }],
  })
})

it('writes the references of a FLUX film as pictures', async () => {
  const asked = { prompt: 'image 1 walks', durationSeconds: 5, images: 1 }
  expect(await generationBody(videos, 'black-forest-labs/flux-3-1-video', asked)).toEqual({
    model: 'black-forest-labs/flux-3-1-video',
    prompt: 'image 1 walks',
    duration: 5,
    input_references: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }],
  })
})
