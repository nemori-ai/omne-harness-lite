import { expect, it } from 'vitest'
import * as root from '../src/index.ts'
import {
  BYTEDANCE_IMAGES_OWNER,
  BYTEDANCE_IMAGES_RECORDS,
  BYTEDANCE_SPEECH_RECORDS,
  BYTEDANCE_VIDEOS_RECORDS,
  createBytedanceFamilies,
  officialBytedanceProfiles,
} from '../src/index.ts'

const retryPolicy = { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) }

it('exports the families, their records and their official profiles, and nothing else', () => {
  expect(Object.keys(root).toSorted()).toEqual([
    'BYTEDANCE_GUIDES',
    'BYTEDANCE_IMAGES_OWNER',
    'BYTEDANCE_IMAGES_RECORDS',
    'BYTEDANCE_SPEECH_OWNER',
    'BYTEDANCE_SPEECH_RECORDS',
    'BYTEDANCE_VIDEOS_OWNER',
    'BYTEDANCE_VIDEOS_RECORDS',
    'createBytedanceFamilies',
    'officialBytedanceProfiles',
  ])
})

it('publishes one current profile per model through openrouter, each with its one output', () => {
  const profiles = officialBytedanceProfiles({ retryPolicy })
  expect(
    profiles.map(profile => [profile.suppliers[0].model, profile.input, profile.output]),
  ).toEqual([
    ['bytedance-seed/seedream-5-5', ['text', 'image'], ['image']],
    ['bytedance/seedance-2.5', ['text', 'image'], ['video']],
    ['bytedance/seedance-2.5-flash', ['text', 'image'], ['video']],
    ['bytedance/seedance-2.6', ['text', 'image'], ['video']],
    ['bytedance/seedance-2.6-flash', ['text', 'image'], ['video']],
    ['bytedance-seed/seed-tts-3-0', ['text'], ['voice']],
    ['bytedance-seed/seed-audio-1-5', ['text', 'image', 'voice'], ['voice']],
  ])
  expect(profiles.every(profile => profile.suppliers[0].provider === 'openrouter')).toBe(true)
  expect(profiles.every(profile => profile.fallback === false)).toBe(true)
  expect(profiles[0]?.suppliers[0].adoption.owner).toBe(BYTEDANCE_IMAGES_OWNER)
  expect(createBytedanceFamilies()).toHaveLength(3)
})

it('asks the image model for a whole answer, and fixes what the speech models require', () => {
  expect(BYTEDANCE_IMAGES_RECORDS.map(record => record.generation.framing)).toEqual(['whole'])
  expect(BYTEDANCE_VIDEOS_RECORDS.some(record => 'framing' in record.generation)).toBe(false)
  expect(BYTEDANCE_SPEECH_RECORDS.map(record => record.generation.fixed)).toEqual([
    { voice: 'multi_female_skye_v3_uranus_bigtts', response_format: 'mp3' },
    { response_format: 'mp3' },
  ])
})

it('takes reference recordings for Seed Audio as audio parts of the request, at most three', () => {
  const audio = BYTEDANCE_SPEECH_RECORDS.find(
    record => record.name === 'bytedance-seed/seed-audio-1-5',
  )
  expect(audio?.generation.parameters.find(each => each.name === 'audios')?.value).toEqual({
    kind: 'media',
    modality: 'voice',
    max: '3',
    maxBytes: '15728640',
    mediaTypes: ['audio/mpeg'],
  })
  expect(audio?.generation.wire.audios?.media?.entry).toBe('input_audio')
})
