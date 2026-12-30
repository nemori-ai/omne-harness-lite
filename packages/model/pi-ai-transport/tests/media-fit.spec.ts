import { describe, expect, it } from 'vitest'
import {
  IMAGE_PART_OVERHEAD_BYTES,
  base64Bytes,
  cutOf,
  imageBudget,
  imageRoom,
  imagesOverCount,
  sharedLine,
  estimatedWireBytes,
  sentSides,
} from '../src/media-fit.ts'

const MIB = 1024 * 1024

// A small seeded generator, so every failing sequence can be replayed from its seed.
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('the bytes the images of a request may take', () => {
  it('is the limit less the room everything else takes, in whole eighths of the limit', () => {
    expect([
      imageBudget(32 * MIB, 1),
      imageBudget(32 * MIB, 4 * MIB),
      imageBudget(32 * MIB, 4 * MIB + 1),
      imageBudget(32 * MIB, 28 * MIB + 1),
      imageBudget(32 * MIB, 40 * MIB),
    ]).toEqual([28 * MIB, 28 * MIB, 24 * MIB, 0, 0])
  })

  it('never lets the images and the rest pass the limit, whatever the limit', () => {
    const next = random(7)
    for (let round = 0; round < 2_000; round++) {
      const limit = 1 + Math.floor(next() * 5_000)
      const fixed = Math.floor(next() * 6_000)
      const budget = imageBudget(limit, fixed)
      expect(budget).toBeGreaterThanOrEqual(0)
      if (fixed <= limit) expect(budget + fixed).toBeLessThanOrEqual(limit)
      expect(imageBudget(limit, fixed + 1)).toBeLessThanOrEqual(budget)
    }
  })

  it('refuses a limit that is not a positive integer', () => {
    for (const limit of [0, -1, 1.5, Number.NaN])
      expect(() => imageBudget(limit, 0)).toThrow(/positive integer/)
  })

  it('leaves the images seven eighths of the limit at most, and never nothing', () => {
    expect([imageRoom(32 * MIB), imageRoom(8), imageRoom(1)]).toEqual([28 * MIB, 7, 1])
  })
})

describe('the images over the count a model takes', () => {
  it('are the oldest, as many as the request has too many', () => {
    expect([
      imagesOverCount(31, 30),
      imagesOverCount(30, 30),
      imagesOverCount(3, 30),
      imagesOverCount(45, 1),
    ]).toEqual([1, 0, 0, 44])
  })

  it('are none when the model sets no count', () => {
    expect(imagesOverCount(10_000, undefined)).toBe(0)
  })
})

describe('the one line for every limit the images are held to', () => {
  it('is the bytes of the images, cut in halves of their room, when bytes are the only limit', () => {
    expect(sharedLine([{ takes: [300, 700, 500], most: 1000 }])).toEqual({
      weights: [300, 700, 500],
      spacing: 500,
    })
  })

  it('is one for each image, cut in halves of the count, when the count is the only limit', () => {
    expect(sharedLine([{ takes: [1, 1, 1], most: 30 }])).toEqual({
      weights: [1, 1, 1],
      spacing: 15,
    })
    expect(sharedLine([{ takes: [1, 1], most: 1 }]).spacing).toBe(1)
  })

  it('weighs an image by the larger share it takes: of the count, or of the bytes', () => {
    // Of 30 images one is a thirtieth; of 1000 bytes, 20 are a fiftieth and 100 are a tenth.
    const line = sharedLine([
      { takes: [1, 1], most: 30 },
      { takes: [20, 100], most: 1000 },
    ])
    expect(line).toEqual({ weights: [34, 100], spacing: 500 })
  })

  it('has cells that a number holds exactly, whatever the limits of a model and of the deployment are together', () => {
    // 3600 images, the 19900000 bytes of a request that AI Studio takes, and the 32 MiB that a deployment carries.
    const { weights, spacing } = sharedLine([
      { takes: [1, 1], most: 3600 },
      { takes: [200_000, 5_000_000], most: 19_900_000 },
      { takes: [200_000, 5_000_000], most: 32 * MIB },
    ])
    expect(spacing).toBe(16 * MIB)
    expect(weights).toEqual([337_231, 8_430_762])
    expect(cutOf({ weights, spacing, needed: 1 })).toBe(1)
  })

  it('has no image and one cell when no limit is set', () => {
    expect(sharedLine([])).toEqual({ weights: [], spacing: 1 })
  })

  it('cuts small images by their count and large ones by their bytes, on generated runs', () => {
    const next = random(11)
    const seen = new Set<string>()
    for (let round = 0; round < 300; round++) {
      const count = 2 + Math.floor(next() * 40)
      const room = 1_000 + Math.floor(next() * 9_000)
      const bytes = Array.from({ length: 1 + Math.floor(next() * 60) }, () =>
        Math.floor(next() * room * 0.6),
      )
      const { weights, spacing } = sharedLine([
        { takes: bytes.map(() => 1), most: count },
        { takes: bytes, most: room },
      ])
      expect(spacing).toBe(Math.floor(room / 2))
      expect(weights).toEqual(bytes.map(each => Math.max(Math.ceil(room / count), each)))
      seen.add(`${count}:${room}:${bytes.join(',')}`)
    }
    expect(seen.size).toBeGreaterThan(295)
  })
})

describe('what an image likely takes on the wire', () => {
  const told = { maxBytes: 4 * MIB, edge: 2000 }

  it('is its bytes in base64 with the frame of its part, when it is sent as it is', () => {
    expect(
      estimatedWireBytes({ ...told, bytes: 300_000, widthPixels: 1600, heightPixels: 900 }),
    ).toBe(IMAGE_PART_OVERHEAD_BYTES + base64Bytes(300_000))
  })

  it('shrinks with the area when the image is larger than the side it is sent with', () => {
    // 4000 x 3000 is sent within 2000: half the side, a quarter of the bytes. So is 1500 x 4000.
    const quarter = IMAGE_PART_OVERHEAD_BYTES + base64Bytes(500_000)
    expect([
      estimatedWireBytes({ ...told, bytes: 2_000_000, widthPixels: 4000, heightPixels: 3000 }),
      estimatedWireBytes({ ...told, bytes: 2_000_000, widthPixels: 1500, heightPixels: 4000 }),
    ]).toEqual([quarter, quarter])
  })

  it('is never more than the most one image is sent with, and takes that when its bytes are not told', () => {
    const most = IMAGE_PART_OVERHEAD_BYTES + base64Bytes(4 * MIB)
    expect([
      estimatedWireBytes({ ...told, bytes: 9 * MIB, widthPixels: null, heightPixels: null }),
      estimatedWireBytes({ ...told, bytes: Number.NaN, widthPixels: 100, heightPixels: 100 }),
      estimatedWireBytes({ ...told, bytes: 0, widthPixels: 100, heightPixels: 100 }),
    ]).toEqual([most, most, most])
  })

  it('does not scale an image whose sides are not told, or one sent with no side limit', () => {
    const whole = IMAGE_PART_OVERHEAD_BYTES + base64Bytes(1_000_000)
    expect([
      estimatedWireBytes({ ...told, bytes: 1_000_000, widthPixels: null, heightPixels: 9000 }),
      estimatedWireBytes({ ...told, bytes: 1_000_000, widthPixels: 9000, heightPixels: null }),
      estimatedWireBytes({
        ...told,
        edge: null,
        bytes: 1_000_000,
        widthPixels: 9000,
        heightPixels: 9000,
      }),
    ]).toEqual([whole, whole, whole])
  })
})

describe('the sides an image is sent with', () => {
  it('are its own while both are within the edge', () => {
    expect(sentSides(1600, 900, 2000)).toEqual({ width: 1600, height: 900 })
    expect(sentSides(2000, 2000, 2000)).toEqual({ width: 2000, height: 2000 })
  })

  it('shrink together until the longer one is the edge, rounded down and never to nothing', () => {
    expect(sentSides(2880, 1800, 2000)).toEqual({ width: 2000, height: 1250 })
    expect(sentSides(1000, 3000, 2000)).toEqual({ width: 666, height: 2000 })
    expect(sentSides(9000, 2, 2000)).toEqual({ width: 2000, height: 1 })
  })
})

describe('where the kept images begin', () => {
  const weights = [4, 4, 4, 4, 4, 4, 4, 4]

  it('is the first image when every image is kept', () => {
    expect(cutOf({ weights, spacing: 10, needed: 0 })).toBe(0)
  })

  it('is the first image of a cell, at the needed image or after it', () => {
    // The weights start at 0, 4, 8, 12, 16, 20, 24, 28: cells of 10 begin at images 0, 3, 5, 8.
    expect([1, 2, 3, 4, 5].map(needed => cutOf({ weights, spacing: 10, needed }))).toEqual([
      3, 3, 3, 5, 5,
    ])
  })

  it('is the needed image itself when no cell begins at it or after it', () => {
    expect([6, 7, 8].map(needed => cutOf({ weights, spacing: 10, needed }))).toEqual([6, 7, 8])
  })

  it('refuses a spacing that is not a positive integer', () => {
    for (const spacing of [0, -3, 2.5])
      expect(() => cutOf({ weights, spacing, needed: 1 })).toThrow(/positive integer/)
  })

  /** The cells told another way: the images at which the sum of the weights before them enters a new cell. */
  function cellStarts(weights: readonly number[], spacing: number): readonly number[] {
    const before = weights.map((_, index) =>
      weights.slice(0, index).reduce((sum, weight) => sum + weight, 0),
    )
    return before.flatMap((sum, index) => {
      const previous = before[index - 1]
      const begins =
        previous === undefined || Math.floor(sum / spacing) !== Math.floor(previous / spacing)
      return begins ? [index] : []
    })
  }

  it('is the earliest cell at the needed image or after it, on generated runs of images', () => {
    const next = random(20261207)
    const seen = new Set<string>()
    for (let round = 0; round < 600; round++) {
      const spacing = 1 + Math.floor(next() * 40)
      const weights = Array.from(
        { length: 1 + Math.floor(next() * 50) },
        () => 1 + Math.floor(next() * 20),
      )
      const starts = cellStarts(weights, spacing)
      for (let needed = 0; needed <= weights.length; needed++)
        expect(cutOf({ weights, spacing, needed })).toBe(
          starts.find(start => start >= needed) ?? needed,
        )
      const total = weights.reduce((sum, weight) => sum + weight, 0)
      expect(starts.length).toBeLessThanOrEqual(Math.floor(total / spacing) + 1)
      seen.add(`${spacing}:${weights.join(',')}`)
    }
    expect(seen.size).toBeGreaterThan(590)
  })

  it('moves later and never back as images are added and more of the oldest must go', () => {
    const next = random(31)
    let moved = 0
    for (let round = 0; round < 400; round++) {
      const spacing = 1 + Math.floor(next() * 40)
      const grown: number[] = []
      let needed = 0
      let cut = 0
      for (let step = 0; step < 40; step++) {
        grown.push(1 + Math.floor(next() * 20))
        needed = Math.min(grown.length, needed + Math.floor(next() * 3))
        const now = cutOf({ weights: grown, spacing, needed })
        expect(now).toBeGreaterThanOrEqual(needed)
        expect(now).toBeGreaterThanOrEqual(cut)
        if (now !== cut) moved += 1
        cut = now
      }
    }
    expect(moved).toBeGreaterThan(1_000)
  })

  it('keeps the cells of the images it already had when more images are added', () => {
    const next = random(99)
    let same = 0
    for (let round = 0; round < 300; round++) {
      const spacing = 1 + Math.floor(next() * 30)
      const whole = Array.from(
        { length: 2 + Math.floor(next() * 40) },
        () => 1 + Math.floor(next() * 15),
      )
      const shorter = whole.slice(0, 1 + Math.floor(next() * (whole.length - 1)))
      const starts = cellStarts(shorter, spacing)
      expect(cellStarts(whole, spacing).filter(start => start < shorter.length)).toEqual(starts)
      for (let needed = 0; needed <= shorter.length; needed++) {
        const before = cutOf({ weights: shorter, spacing, needed })
        const after = cutOf({ weights: whole, spacing, needed })
        if (starts.includes(before)) {
          expect(after).toBe(before)
          same += 1
        } else expect(after).toBeGreaterThanOrEqual(before)
      }
    }
    expect(same).toBeGreaterThan(2_000)
  })
})
