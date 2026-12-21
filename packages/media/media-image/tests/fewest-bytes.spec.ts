import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { VariantTarget } from '@omne-harness/media-contract'
import { createImageCodec } from '@omne-harness/media-image'

const config = { maxWidth: 4096, maxHeight: 4096, maxDecodedBytes: 4096 * 4096 * 4, concurrency: 1 }
const codec = createImageCodec(config)

/** A photograph-like picture: smooth light with grain, which PNG keeps losslessly at great cost. */
async function photo(width: number, height: number, alpha = false): Promise<Uint8Array> {
  const channels = alpha ? 4 : 3
  const raw = Buffer.alloc(width * height * channels)
  let seed = 7
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      const grain = (seed % 17) - 8
      const at = (y * width + x) * channels
      raw[at] = Math.max(0, Math.min(255, Math.floor((x * 255) / width) + grain))
      raw[at + 1] = Math.max(0, Math.min(255, Math.floor((y * 255) / height) + grain))
      raw[at + 2] = Math.max(0, Math.min(255, 128 + grain))
      if (alpha) raw[at + 3] = x < width / 2 ? 255 : 128
    }
  return new Uint8Array(await sharp(raw, { raw: { width, height, channels } }).png().toBuffer())
}

const target = (mediaTypes: readonly string[], fewestBytes: boolean): VariantTarget => ({
  mediaTypes,
  maxBytes: 4 * 1024 * 1024,
  maxWidth: 2000,
  maxHeight: 2000,
  ...(fewestBytes ? { fewestBytes: true } : {}),
})
const ALL = ['image/png', 'image/jpeg', 'image/webp']

async function fitted(bytes: Uint8Array, to: VariantTarget, by = codec) {
  const answer = await by.fit(bytes, to)
  if ('failure' in answer) throw new Error(`fit failed: ${answer.failure.kind}`)
  return answer.ok
}

describe('a picture sent again with every request, so its bytes count most', () => {
  it('goes as the smallest lossy encoding the target takes, at the pixels it has', async () => {
    const original = await photo(1200, 800)
    const both = await fitted(original, target(ALL, true))
    const jpeg = await fitted(original, target(['image/jpeg'], true))
    const webp = await fitted(original, target(['image/webp'], true))
    expect(both.bytes.byteLength).toBe(Math.min(jpeg.bytes.byteLength, webp.bytes.byteLength))
    expect([both.widthPixels, both.heightPixels]).toEqual([1200, 800])
    expect(both.bytes.byteLength).toBeLessThan(original.byteLength / 4)
  })

  it('keeps a picture that shows through as PNG', async () => {
    const answer = await fitted(await photo(600, 400, true), target(ALL, true))
    expect(answer.mediaType).toBe('image/png')
  })

  it('is the same bytes from two codecs, so a request repeats byte for byte', async () => {
    const original = await photo(900, 600)
    const other = createImageCodec(config)
    const one = await fitted(original, target(ALL, true))
    const two = await fitted(original, target(ALL, true), other)
    expect(Buffer.from(two.bytes).equals(Buffer.from(one.bytes))).toBe(true)
  })

  it('leaves the order of a target that does not ask for it as it was: its own type first', async () => {
    const answer = await fitted(await photo(600, 400), target(ALL, false))
    expect(answer.mediaType).toBe('image/png')
  })
})

// Every cell of a grid over the axes the plan turns on: the sides against the target's, a picture
// that shows through or not, and each set of types a target may take.
const SUBSETS = [1, 2, 3, 4, 5, 6, 7].map(mask => ALL.filter((_, at) => (mask >> at) & 1))

describe('every picture and every target that wants the fewest bytes', () => {
  it('gets a version of a type it takes, within its bytes and sides, at the same pixels when they fit, the same from any codec', async () => {
    const other = createImageCodec(config)
    for (const [width, height] of [
      [9, 8],
      [120, 150],
      [240, 97],
    ] as const)
      for (const alpha of [false, true]) {
        const original = await photo(width, height, alpha)
        for (const mediaTypes of SUBSETS)
          for (const side of [4, 130, 300]) {
            const to: VariantTarget = {
              mediaTypes,
              maxBytes: 4 * 1024 * 1024,
              maxWidth: side,
              maxHeight: side,
              fewestBytes: true,
            }
            const one = await codec.fit(original, to)
            expect(await other.fit(original, to)).toEqual(one)
            if ('failure' in one) continue
            const made = one.ok
            expect(mediaTypes).toContain(made.mediaType)
            expect(made.bytes.byteLength).toBeLessThanOrEqual(to.maxBytes)
            expect(Math.max(made.widthPixels, made.heightPixels)).toBeLessThanOrEqual(side)
            if (width <= side && height <= side)
              expect([made.widthPixels, made.heightPixels]).toEqual([width, height])
          }
      }
  })
})
