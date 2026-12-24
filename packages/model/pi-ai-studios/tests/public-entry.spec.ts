import { generationBody } from '@omne-harness/pi-ai-transport/testing'
import { expect, it } from 'vitest'
import * as root from '../src/index.ts'
import {
  STUDIOS_SPEECH_RECORDS,
  STUDIOS_VIDEOS_OWNER,
  STUDIOS_VIDEOS_RECORDS,
  createStudiosFamilies,
  officialStudiosProfiles,
} from '../src/index.ts'

const retryPolicy = { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) }

it('exports the families, their records and their official profiles, and nothing else', () => {
  expect(Object.keys(root).toSorted()).toEqual([
    'STUDIOS_GUIDES',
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
    ['black-forest-labs/flux-3-1-video', ['text', 'image'], ['video']],
    ['heygen/heygen-avatar-6', ['text', 'image', 'voice'], ['video']],
    ['heygen/heygen-avatar-6-turbo', ['text', 'image', 'voice'], ['video']],
    ['stepfun/stepaudio-3-tts', ['text'], ['voice']],
    ['assemblyai/assemblyai-tts-1-1', ['text'], ['voice']],
    ['fish-audio/s3-pro', ['text', 'voice'], ['voice']],
  ])
  expect(profiles.every(profile => profile.suppliers[0].provider === 'openrouter')).toBe(true)
  expect(profiles[0]?.suppliers[0].adoption.owner).toBe(STUDIOS_VIDEOS_OWNER)
  expect(createStudiosFamilies()).toHaveLength(2)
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
  for (const record of STUDIOS_VIDEOS_RECORDS.slice(1)) {
    const required = record.generation.parameters.filter(each => each.required)
    expect(required.map(each => each.name)).toEqual(['images', 'audios'])
    expect(record.generation.wire.audios?.media?.entry).toBe('audio_url')
  }
})

it('writes the references of a FLUX film as pictures', async () => {
  const [videos] = createStudiosFamilies()
  if (videos === undefined) throw new Error('absent')
  const asked = { prompt: 'image 1 walks', durationSeconds: 5, images: 1 }
  expect(await generationBody(videos, 'black-forest-labs/flux-3-1-video', asked)).toEqual({
    model: 'black-forest-labs/flux-3-1-video',
    prompt: 'image 1 walks',
    duration: 5,
    input_references: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }],
  })
})
