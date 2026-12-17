import { describe, expect, it } from 'vitest'
import { mediaConfig } from '../../../src/rows/media/index.ts'

describe('the media row configuration', () => {
  it('gives each kind of medium its own limit, with video the largest', () => {
    expect(mediaConfig.parse({}).maxBytes).toEqual({
      image: 20 * 1024 * 1024,
      voice: 25 * 1024 * 1024,
      video: 256 * 1024 * 1024,
      file: 32 * 1024 * 1024,
    })
  })
})

describe('the limits of products stored inside the server', () => {
  const MIB = 1024 * 1024
  it('let a video or a file be as large as 16 GiB, and keep pictures and recordings at the limits of uploads', () => {
    const parsed = mediaConfig.parse({})
    expect(parsed.productMaxBytes).toEqual({
      image: 20 * MIB,
      voice: 25 * MIB,
      video: 16 * 1024 * MIB,
      file: 16 * 1024 * MIB,
    })
    expect([parsed.productMaxBytes.image, parsed.productMaxBytes.voice]).toEqual([
      parsed.maxBytes.image,
      parsed.maxBytes.voice,
    ])
  })

  it('are set apart from the limits of uploads: one moves without the other', () => {
    const parsed = mediaConfig.parse({ productMaxBytes: { file: 7 } })
    expect([parsed.productMaxBytes.file, parsed.maxBytes.file]).toEqual([7, 32 * MIB])
    expect(mediaConfig.parse({ maxBytes: { file: 9 } }).productMaxBytes.file).toBe(16 * 1024 * MIB)
  })
})
