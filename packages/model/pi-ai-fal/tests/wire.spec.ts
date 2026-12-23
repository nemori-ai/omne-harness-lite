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
