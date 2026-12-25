import { generationBody } from '@omne-harness/pi-ai-transport/testing'
import { expect, it } from 'vitest'
import { createFalFamily } from '../src/index.ts'

const fal = createFalFamily()

it('sings the lyrics it is given, and plays without a voice when it is given none', async () => {
  const model = 'fal-ai/minimax-music/v2.6'
  expect(await generationBody(fal, model, { prompt: 'folk' })).toEqual({
    prompt: 'folk',
    is_instrumental: true,
  })
  expect(await generationBody(fal, model, { prompt: 'folk', lyrics: '[Verse]\nla' })).toEqual({
    prompt: 'folk',
    lyrics: '[Verse]\nla',
    is_instrumental: false,
  })
})

it('writes what the schema of each model names it', async () => {
  expect(
    await generationBody(fal, 'fal-ai/flux/schnell', { prompt: 'x', count: 4, seed: 3 }),
  ).toEqual({ prompt: 'x', num_images: 4, seed: 3 })
  expect(
    await generationBody(fal, 'fal-ai/ltx-video', { prompt: 'x', negativePrompt: 'blur', seed: 3 }),
  ).toEqual({ prompt: 'x', negative_prompt: 'blur', seed: 3 })
  expect(
    await generationBody(fal, 'fal-ai/kokoro/american-english', { prompt: 'x', voice: 'am_puck' }),
  ).toEqual({ prompt: 'x', voice: 'am_puck' })
})

const stored = expect.stringMatching(/^omne-upload:/u) as string

it('names the video it works on apart from what the prompt may refer to', async () => {
  expect(
    await generationBody(fal, 'alibaba/happy-wan/edit-video', {
      prompt: 'put the hat of Image 1 on the man of Video 1',
      sourceVideo: 1,
      images: 2,
      videos: 1,
      audios: 1,
    }),
  ).toEqual({
    prompt: 'put the hat of Image 1 on the man of Video 1',
    video_url: stored,
    reference_image_urls: [stored, stored],
    reference_video_urls: [stored],
    reference_audio_urls: [stored],
  })
  expect(
    await generationBody(fal, 'alibaba/happy-wan/extend-video', {
      prompt: 'he walks on',
      sourceVideo: 1,
      videos: 1,
      durationSeconds: 45,
    }),
  ).toEqual({
    prompt: 'he walks on',
    video_url: stored,
    reference_video_urls: [stored],
    duration: 45,
  })
})

it('sends the pictures, films and recordings a new film follows, each in its own list', async () => {
  expect(
    await generationBody(fal, 'alibaba/happy-wan/reference-to-video', {
      prompt: 'the woman of Image 1 dances as in Video 1 to Audio 1',
      images: 1,
      videos: 2,
      audios: 1,
      durationSeconds: 5,
      aspectRatio: 'adaptive',
      resolution: '480p',
      audio: true,
    }),
  ).toEqual({
    prompt: 'the woman of Image 1 dances as in Video 1 to Audio 1',
    reference_image_urls: [stored],
    reference_video_urls: [stored, stored],
    reference_audio_urls: [stored],
    duration: 5,
    aspect_ratio: 'adaptive',
    resolution: '480p',
    audio: true,
  })
})

it.each([
  ['descript/lipsync/v2.5', { sourceVideo: 1, audios: 1 }, ['audio_url', 'sync_mode', 'video_url']],
  [
    'bytedance/seed-audio-1.5/video-translation',
    { sourceVideo: 1, language: 'zh' },
    ['target_language', 'video_url'],
  ],
  [
    'bytedance/seed-audio-1.5/video-dubbing',
    { sourceVideo: 1, prompt: 'x' },
    ['output_format', 'prompt', 'video_url'],
  ],
  ['bytedance/seed-audio-1.5/stem-separation', { sourceAudio: 1 }, ['audio_url', 'output_format']],
])('puts what %s works on in the one field its schema has for it', async (model, given, fields) => {
  const body = (await generationBody(fal, model, given)) as Record<string, unknown>
  expect(Object.keys(body).toSorted()).toEqual(fields)
  expect(body[fields.find(name => name.endsWith('_url')) ?? '']).toEqual(stored)
})
