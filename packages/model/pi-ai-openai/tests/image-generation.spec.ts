import { generationBody } from '@omne-harness/pi-ai-transport/testing'
import { expect, it } from 'vitest'
import { createOpenAiImagesFamily } from '../src/index.ts'

it('asks for several images in one whole answer, and for one in a stream', async () => {
  const family = createOpenAiImagesFamily()
  const model = 'openai/gpt-image-2.6-flare'
  const asked = { prompt: 'x', quality: 'max', aspectRatio: '3:1' }
  const body = { model, prompt: 'x', quality: 'max', aspect_ratio: '3:1' }
  expect(await generationBody(family, model, { ...asked, count: 10 })).toEqual({ ...body, n: 10 })
  expect(await generationBody(family, model, asked)).toEqual({ ...body, stream: true })
})
