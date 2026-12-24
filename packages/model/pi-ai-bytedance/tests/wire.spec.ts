import { generationBody } from '@omne-harness/pi-ai-transport/testing'
import { expect, it } from 'vitest'
import { createBytedanceFamilies } from '../src/index.ts'

const [images, videos, speech] = createBytedanceFamilies()
if (images === undefined || videos === undefined || speech === undefined) throw new Error('absent')
const THREE_BYTES = 'AAAA'

it('writes the references of a Seedance film as pictures, with its length and its seed as numbers', async () => {
  const picture = {
    type: 'image_url',
    image_url: { url: `data:image/png;base64,${THREE_BYTES}` },
  }
  expect(
    await generationBody(videos, 'bytedance/seedance-2.5', {
      prompt: 'the cat of Image 1 on the roof of Image 2',
      durationSeconds: 30,
      images: 2,
      seed: 7,
    }),
  ).toEqual({
    model: 'bytedance/seedance-2.5',
    prompt: 'the cat of Image 1 on the roof of Image 2',
    duration: 30,
    input_references: [picture, picture],
    seed: 7,
  })
})

it('writes the two frames of a Seedance 2.6 film, silent, as mov for either provider', async () => {
  const frame = (frame_type: string) => ({
    type: 'image_url',
    image_url: { url: `data:image/png;base64,${THREE_BYTES}` },
    frame_type,
  })
  expect(
    await generationBody(videos, 'bytedance/seedance-2.6', {
      prompt: 'the lights go out',
      durationSeconds: 4,
      resolution: '4K',
      audio: false,
      firstFrame: 1,
      lastFrame: 1,
      'x-format': 'mov',
    }),
  ).toEqual({
    model: 'bytedance/seedance-2.6',
    prompt: 'the lights go out',
    duration: 4,
    resolution: '4K',
    generate_audio: false,
    frame_images: [frame('first_frame'), frame('last_frame')],
    provider: { options: { seed: { output_format: 'mov' }, byteplus: { output_format: 'mov' } } },
  })
})

it('writes the picture of Seed Audio beside nothing else, in the list its recordings go in', async () => {
  expect(
    await generationBody(speech, 'bytedance-seed/seed-audio-1-5', { prompt: 'say hi', images: 1 }),
  ).toEqual({
    model: 'bytedance-seed/seed-audio-1-5',
    input: 'say hi',
    response_format: 'mp3',
    input_references: [
      { type: 'image_url', image_url: { url: `data:image/png;base64,${THREE_BYTES}` } },
    ],
  })
})

it('writes every ratio and size of Seedream as asked', async () => {
  const asked = { prompt: 'x', aspectRatio: '9:19.5', resolution: '1.5K' }
  expect(await generationBody(images, 'bytedance-seed/seedream-5-5', asked)).toEqual({
    model: 'bytedance-seed/seedream-5-5',
    prompt: 'x',
    aspect_ratio: '9:19.5',
    resolution: '1.5K',
  })
})
