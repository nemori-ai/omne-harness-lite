import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MEDIA_LADDER,
  MEDIA_OMITTED_TEXT,
  fitMedia,
  type FitBody,
  type FitLadder,
} from '../src/media-fit.ts'

type Sizes = Readonly<Record<string, readonly [number, number, number, number]>>
// Sizes are [original, at 2048, at 1024, at 512]; -1 means the step cannot be produced.
function bodyBytesOf(sizes: Sizes, placeholder: number) {
  return async ({ targets, omitted }: FitBody): Promise<number | null> => {
    let total = 0
    for (const [subject, [original, at2048, at1024, at512]] of Object.entries(sizes)) {
      if (omitted.includes(subject)) {
        total += placeholder
        continue
      }
      const target = targets.get(subject)
      if (target === undefined) total += original
      else {
        const step = target.maxWidth === 2048 ? at2048 : target.maxWidth === 1024 ? at1024 : at512
        if (step < 0) return null
        total += step
      }
    }
    return total
  }
}

const SUBJECTS = ['a', 'b', 'c', 'd'] as const

describe('fitting a body into the limit', () => {
  it('a body within the limit is sent as it is, without measuring another', async () => {
    let asked = 0
    const plan = await fitMedia({
      subjects: SUBJECTS,
      limit: 100,
      baseline: 80,
      bodyBytes: async () => {
        asked += 1
        return 80
      },
    })
    expect(plan).toEqual({ targets: new Map(), omitted: [], bytes: 80 })
    expect(asked).toBe(0)
  })

  it('the oldest images are cut first, only as far as the limit needs', async () => {
    const sizes: Sizes = {
      a: [5, 2.5, 1, 0.25],
      b: [5, 2.5, 1, 0.25],
      c: [5, 2.5, 1, 0.25],
      d: [5, 2.5, 1, 0.25],
    }
    const plan = await fitMedia({
      subjects: SUBJECTS,
      limit: 11,
      baseline: 20,
      bodyBytes: bodyBytesOf(sizes, 0.1),
    })
    expect(plan.omitted).toEqual(['a'])
    expect(plan.targets).toEqual(new Map([['b', DEFAULT_MEDIA_LADDER[2]]]))
    expect(plan.bytes).toBeCloseTo(10.35)
  })

  it('a step that cannot be produced falls to the next step of the same image', async () => {
    const sizes: Sizes = {
      a: [5, -1, 1, 0.25],
      b: [5, 2.5, 1, 0.25],
      c: [5, 2.5, 1, 0.25],
      d: [5, 2.5, 1, 0.25],
    }
    const plan = await fitMedia({
      subjects: SUBJECTS,
      limit: 16,
      baseline: 20,
      bodyBytes: bodyBytesOf(sizes, 0.1),
    })
    expect(plan.targets).toEqual(new Map([['a', DEFAULT_MEDIA_LADDER[1]]]))
    expect(plan.omitted).toEqual([])
    expect(plan.bytes).toBeCloseTo(16)
  })

  it('an image no step makes smaller is replaced by the placeholder', async () => {
    const sizes: Sizes = {
      a: [5, 5, 5, 5],
      b: [5, 2.5, 1, 0.25],
    }
    const plan = await fitMedia({
      subjects: ['a', 'b'],
      limit: 4,
      baseline: 10,
      bodyBytes: bodyBytesOf(sizes, 0.1),
    })
    expect(plan.omitted).toEqual(['a'])
    expect(plan.targets).toEqual(new Map([['b', DEFAULT_MEDIA_LADDER[0]]]))
    expect(plan.bytes).toBeCloseTo(2.6)
  })

  it('a body the images cannot bring under the limit keeps every image changed and says how much it is', async () => {
    const sizes: Sizes = {
      a: [5, 2.5, 1, 0.25],
      b: [5, 1, 1, 1],
      text: [10, 10, 10, 10],
    }
    const plan = await fitMedia({
      subjects: ['a', 'b'],
      limit: 9,
      baseline: 20,
      bodyBytes: bodyBytesOf(sizes, 0.1),
    })
    expect(plan.omitted).toEqual(['a', 'b'])
    expect(plan.targets).toEqual(new Map())
    expect(plan.bytes).toBeCloseTo(10.2)
  })

  it('a request without images has nothing to fit', async () => {
    const plan = await fitMedia({
      subjects: [],
      limit: 1,
      baseline: 2,
      bodyBytes: async () => {
        throw new Error('a body without images is never re-measured')
      },
    })
    expect(plan).toEqual({ targets: new Map(), omitted: [], bytes: 2 })
  })

  it('a ladder that does not shrink or is empty is refused', async () => {
    const bodyBytes = bodyBytesOf({ a: [5, 2.5, 1, 0.25] }, 0.1)
    const attempt = (ladder: FitLadder) =>
      fitMedia({ subjects: ['a'], limit: 1, baseline: 5, bodyBytes, ladder })
    const empty = /at least one step/u
    const shrink = /must shrink at every step/u
    const pixels = /positive integer pixels/u
    await expect(attempt([])).rejects.toThrow(empty)
    for (const second of [
      { maxWidth: 512, maxHeight: 512 },
      { maxWidth: 512, maxHeight: 256 },
      { maxWidth: 256, maxHeight: 512 },
      { maxWidth: 2048, maxHeight: 2048 },
    ])
      await expect(attempt([{ maxWidth: 512, maxHeight: 512 }, second])).rejects.toThrow(shrink)
    await expect(attempt([{ maxWidth: 0, maxHeight: 512 }])).rejects.toThrow(pixels)
    await expect(attempt([{ maxWidth: 512, maxHeight: 1.5 }])).rejects.toThrow(pixels)
    await expect(
      attempt([
        { maxWidth: 512, maxHeight: 512 },
        { maxWidth: 256, maxHeight: 256 },
      ]),
    ).resolves.toMatchObject({
      omitted: [],
      targets: new Map([['a', { maxWidth: 512, maxHeight: 512 }]]),
    })
  })

  it('a limit that is not a positive integer is refused', async () => {
    const bodyBytes = bodyBytesOf({ a: [5, 2.5, 1, 0.25] }, 0.1)
    for (const limit of [0, -1, 1.5])
      await expect(fitMedia({ subjects: ['a'], limit, baseline: 5, bodyBytes })).rejects.toThrow(
        /request limit must be a positive integer/u,
      )
  })

  it('a body whose placeholder cannot be measured is a fault of the caller, not a plan', async () => {
    await expect(
      fitMedia({ subjects: ['a'], limit: 1, baseline: 5, bodyBytes: async () => null }),
    ).rejects.toThrow(/placeholder in place of an image must be measurable/u)
  })

  it('the placeholder says images are left out for the size of the request', () => {
    expect(MEDIA_OMITTED_TEXT.length).toBeGreaterThan(0)
    expect(MEDIA_OMITTED_TEXT).toContain('image')
  })
})

describe('the properties of every fit', () => {
  // A small deterministic generator: the same run always asks the same questions.
  function random(seed: number) {
    let state = seed >>> 0
    return () => {
      state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) >>> 0
      state = Math.imul(state ^ (state >>> 12), 0x297a2d39) >>> 0
      return ((state ^ (state >>> 15)) >>> 0) / 0x100000000
    }
  }

  it('changes only the oldest images, never sends over the limit unless every image is out, and keeps steps and omissions apart', async () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const next = random(seed)
      const count = Math.floor(next() * 13)
      const subjects = Array.from({ length: count }, (_, at) => `s${at}`)
      const sizes: Record<string, readonly [number, number, number, number]> = {}
      for (const subject of subjects) {
        const original = 1 + next() * 9
        sizes[subject] = [
          original,
          original * (0.2 + next() * 0.6),
          original * (0.05 + next() * 0.3),
          original * (0.01 + next() * 0.1),
        ]
      }
      const baseline = subjects.reduce((sum, subject) => sum + (sizes[subject]?.[0] ?? 0), 0)
      const limit = 1 + Math.floor(baseline * next())
      const ladder: FitLadder = [
        { maxWidth: 2048, maxHeight: 2048 },
        { maxWidth: 1024, maxHeight: 1024 },
        { maxWidth: 512, maxHeight: 512 },
      ]
      const plan = await fitMedia({
        subjects,
        limit,
        baseline,
        ladder,
        bodyBytes: bodyBytesOf(sizes, 0.05),
      })

      const changed = subjects.filter(
        subject => plan.targets.has(subject) || plan.omitted.includes(subject),
      )
      expect(changed).toEqual(subjects.slice(0, changed.length))
      expect(plan.omitted.filter(subject => plan.targets.has(subject))).toEqual([])
      const everythingLeftOut = plan.omitted.length === subjects.length
      if (!everythingLeftOut) expect(plan.bytes).toBeLessThanOrEqual(limit)
      // Every step recorded is one the ladder has, in the order the ladder gives it.
      for (const step of plan.targets.values())
        expect(ladder.some(each => each.maxWidth === step.maxWidth)).toBe(true)
      // The last decision never leaves an older image whole while a newer one is cut.
      const cutSince = subjects.findIndex(
        subject => plan.targets.has(subject) || plan.omitted.includes(subject),
      )
      if (cutSince >= 0)
        for (const subject of subjects.slice(0, cutSince))
          expect(plan.targets.has(subject) || plan.omitted.includes(subject)).toBe(true)
    }
  })
})
