import fc from 'fast-check'
import { expect, it } from 'vitest'
import { frameTimes, videoReader } from '@omne-harness/video'

const rootEntry = await import('@omne-harness/video')

const TOOLS = { ffmpeg: '/bin/false', ffprobe: '/bin/false' }
const BUDGET = {
  maxConcurrent: 1,
  maxVideoBytes: 1,
  maxFrames: 1,
  maxFrameEdge: 1,
  maxAudioSeconds: 1,
  timeoutMs: 1,
}

it('the root entry exports the reader, the frame times and the shortest sound', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).toSorted()).toEqual([
    'SHORTEST_AUDIO_SECONDS',
    'frameTimes',
    'videoReader',
  ])
})

it('frame times lie in [start, end), rise strictly, step by 1/fps and are at least one', () => {
  fc.assert(
    fc.property(
      fc.double({ min: 0, max: 3600, noNaN: true }),
      fc.double({ min: 0.001, max: 60, noNaN: true }),
      fc.constantFrom(0.25, 0.5, 1, 2, 3, 4, 8, 24),
      (start, length, fps) => {
        const times = frameTimes(start, start + length, fps)
        expect(times.length).toBe(Math.max(1, Math.ceil(length * fps - 1e-9)))
        expect(times[0]).toBeCloseTo(start, 3)
        for (const [index, at] of times.entries()) {
          if (index > 0) expect(at).toBeGreaterThan(times[index - 1] ?? -1)
          if (index > 0) expect(at).toBeLessThan(start + length + 0.0005)
          expect(at).toBeCloseTo(start + index / fps, 3)
        }
      },
    ),
  )
})

it('refuses to build a reader without both paths or with a budget that is not positive', () => {
  expect(() => videoReader({ ...TOOLS, ffmpeg: '' }, BUDGET)).toThrow(RangeError)
  for (const key of Object.keys(BUDGET))
    expect(() => videoReader(TOOLS, { ...BUDGET, [key]: 0 }), key).toThrow(RangeError)
  expect(() => videoReader(TOOLS, BUDGET)).not.toThrow()
})
