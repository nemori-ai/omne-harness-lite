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
  expect(profiles.map(profile => [profile.suppliers[0].model, profile.output])).toEqual([
    ['bytedance-seed/seedream-5-5', ['image']],
    ['bytedance/seedance-2.5', ['video']],
    ['bytedance-seed/seed-tts-3-0', ['voice']],
    ['bytedance-seed/seed-audio-1-5', ['voice']],
  ])
  expect(profiles.every(profile => profile.suppliers[0].provider === 'openrouter')).toBe(true)
  expect(profiles.every(profile => profile.fallback === false)).toBe(true)
  expect(profiles[0]?.suppliers[0].adoption.owner).toBe(BYTEDANCE_IMAGES_OWNER)
  expect(createBytedanceFamilies()).toHaveLength(3)
})

it('asks the image model for a whole answer, and fixes what the speech models require', () => {
  expect(BYTEDANCE_IMAGES_RECORDS.map(record => record.generation.framing)).toEqual(['whole'])
  expect(BYTEDANCE_VIDEOS_RECORDS.map(record => record.generation.framing)).toEqual([undefined])
  expect(BYTEDANCE_SPEECH_RECORDS.map(record => record.generation.fixed)).toEqual([
    { voice: 'multi_female_skye_v3_uranus_bigtts', response_format: 'mp3' },
    { response_format: 'mp3' },
  ])
})
