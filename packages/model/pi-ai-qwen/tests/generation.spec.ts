import { generationBody } from '@omne-harness/pi-ai-transport/testing'
import { expect, it } from 'vitest'
import {
  QWEN_SPEECH_RECORDS,
  QWEN_VIDEOS_OWNER,
  createQwenGenerationFamilies,
  officialQwenGenerationProfiles,
} from '../src/index.ts'

const retryPolicy = { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) }

it('publishes the Alibaba video, speech and transcription models through openrouter, with what each takes in and gives', () => {
  const profiles = officialQwenGenerationProfiles({ retryPolicy })
  expect(
    profiles.map(profile => [profile.suppliers[0].model, profile.input, profile.output]),
  ).toEqual([
    ['alibaba/happywan', ['text', 'image'], ['video']],
    ['alibaba/happywan-prime', ['text', 'image'], ['video']],
    ['qwen/qwen-audio-3.1-tts-flash', ['text'], ['voice']],
    ['qwen/qwen-audio-3.1-tts-plus', ['text'], ['voice']],
    ['qwen/qwen-audio-3.1-tts-next', ['text'], ['voice']],
    ['qwen/qwen3-tts-1.7b', ['text'], ['voice']],
    ['qwen/qwen3-asr-0.6b', ['text', 'voice'], ['text']],
  ])
  expect(profiles[0]?.suppliers[0].adoption.owner).toBe(QWEN_VIDEOS_OWNER)
  expect(createQwenGenerationFamilies()).toHaveLength(3)
})

it('fixes the first voice where the upstream requires one, and offers no voice where it takes none', () => {
  expect(QWEN_SPEECH_RECORDS.map(record => record.generation.fixed)).toEqual([
    { voice: 'longanhuan_v3.1', response_format: 'mp3' },
    { voice: 'longanlingxin_v3.1', response_format: 'mp3' },
    { response_format: 'mp3' },
    { voice: 'vivian', response_format: 'mp3' },
  ])
  const next = QWEN_SPEECH_RECORDS[2]
  expect(next?.generation.parameters.map(each => each.name)).toEqual(['text', 'x-speed'])
})

it('writes the references of a HappyWan film as pictures beside its seed, and its 4K only for the prime one', async () => {
  const [videos] = createQwenGenerationFamilies()
  if (videos === undefined) throw new Error('absent')
  const picture = { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }
  expect(
    await generationBody(videos, 'alibaba/happywan-prime', {
      prompt: 'Image 1 walks',
      durationSeconds: 5,
      resolution: '4K',
      images: 2,
      seed: 1,
    }),
  ).toEqual({
    model: 'alibaba/happywan-prime',
    prompt: 'Image 1 walks',
    duration: 5,
    resolution: '4K',
    input_references: [picture, picture],
    seed: 1,
  })
  const sizes = officialQwenGenerationProfiles({ retryPolicy })
    .slice(0, 2)
    .map(({ parameters }) => parameters.find(({ name }) => name === 'resolution')?.value)
  expect(sizes.map(rule => rule?.kind === 'choice' && rule.values.includes('4K'))).toEqual([
    false,
    true,
  ])
})
