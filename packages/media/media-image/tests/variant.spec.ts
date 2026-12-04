import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { VariantTarget } from '@omne-harness/media-contract'
import { createImageCodec } from '@omne-harness/media-image'

const codec = createImageCodec({
  maxWidth: 4096,
  maxHeight: 4096,
  maxDecodedBytes: 4096 * 4096 * 4,
  concurrency: 1,
})

/** A screenshot-sized gradient, as a PNG: what a picture of a screen looks like to a codec. */
async function screenshot(width: number, height: number): Promise<Uint8Array> {
  const raw = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 3
      raw[at] = Math.floor((x * 255) / width)
      raw[at + 1] = Math.floor((y * 255) / height)
      raw[at + 2] = Math.floor(((x + y) * 255) / (width + height))
    }
  return new Uint8Array(
    await sharp(raw, { raw: { width, height, channels: 3 } })
      .png()
      .toBuffer(),
  )
}

const pngTarget = (maxWidth: number): VariantTarget => ({
  mediaTypes: ['image/png'],
  maxBytes: 10 * 1024 * 1024,
  maxWidth,
  maxHeight: maxWidth,
})

describe('a PNG version within a pixel step of a wire that takes only PNG', () => {
  it('is smaller at every step the ladder takes, and at the pixels the step asks for', async () => {
    const original = await screenshot(2880, 1800)
    let previous = original.byteLength
    for (const width of [2048, 1024, 512]) {
      const answer = await codec.fit(original, pngTarget(width))
      if ('failure' in answer) throw new Error(`fit failed: ${answer.failure.kind}`)
      const meta = await sharp(answer.ok.bytes).metadata()
      expect([answer.ok.mediaType, meta.width, meta.height]).toEqual([
        'image/png',
        width,
        Math.round((width / 2880) * 1800),
      ])
      expect(answer.ok.bytes.byteLength).toBeLessThan(previous)
      previous = answer.ok.bytes.byteLength
    }
  })
})
