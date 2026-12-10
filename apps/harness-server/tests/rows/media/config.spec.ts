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
