import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { JsonValue } from '@omne-harness/json-text'
import {
  defaultFrames,
  videoFragmentOf,
  videoReadingArguments,
  videoReadingOf,
  type MediaReaderBinding,
  type VideoReading,
} from '@omne-harness/model-contract'

const FILES: MediaReaderBinding = { tool: 'Files', command: 'open' }
const VIDEO = {
  storage: 's',
  key: 'k-video',
  mediaType: 'video/mp4',
  bytes: '100',
  digest: 'd'.repeat(64),
}

const str = (value: string): JsonValue => ({ kind: 'string', value })
const num = (value: number): JsonValue => ({ kind: 'number', lexeme: String(value) })
const obj = (members: Record<string, JsonValue>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(members).map(([key, value]) => ({ key, value })),
})
const refJson = obj(Object.fromEntries(Object.entries(VIDEO).map(([k, v]) => [k, str(v)])))
const open = (params: Record<string, JsonValue>, command = 'open') =>
  obj({ command: str(command), params: obj(params) })

const interval = fc
  .tuple(fc.integer({ min: 0, max: 3600 }), fc.integer({ min: 1, max: 600 }))
  .map(([start, length]) => ({ startSeconds: start / 4, endSeconds: (start + length) / 4 }))
const pixels = fc.integer({ min: 1, max: 4096 })
const asked = fc.constantFrom(['frames'], ['audio'], ['frames', 'audio'], undefined)
const options = fc.option(
  fc.record({
    fps: fc.integer({ min: 1, max: 120 }).map(n => n / 4),
    size: fc.option(fc.record({ width: pixels, height: pixels }), { nil: null }),
    crop: fc.option(fc.record({ x: fc.nat(100), y: fc.nat(100), width: pixels, height: pixels }), {
      nil: null,
    }),
  }),
  { nil: undefined },
)
const readings: fc.Arbitrary<VideoReading> = fc.oneof(
  fc.constant<VideoReading>({ kind: 'describe', ref: VIDEO }),
  fc.tuple(interval, asked, options).map(([span, modalities, frames]) => {
    const fragment = videoFragmentOf({ ...span, modalities, frames })
    if (fragment === null) throw new Error('the generator made a fragment the reader refuses')
    return { kind: 'read', ref: VIDEO, fragment } as const
  }),
)

describe('a reading of a video in the arguments of the reader (I-1, I-7)', () => {
  it('reads back as the reading it was written from, frame options and all', () => {
    fc.assert(
      fc.property(readings, reading => {
        expect(videoReadingOf(FILES, videoReadingArguments(FILES, reading))).toEqual(reading)
      }),
    )
  })

  it('writes the frame options it filled in, so a reader on the other side asks for the same frames', () => {
    const reading = videoReadingOf(
      FILES,
      open({ ref: refJson, start_seconds: num(0), end_seconds: num(28) }),
    )
    expect(reading).toEqual({
      kind: 'read',
      ref: VIDEO,
      fragment: {
        startSeconds: 0,
        endSeconds: 28,
        modalities: ['frames', 'audio'],
        frames: defaultFrames(0, 28),
      },
    })
    expect(JSON.stringify(videoReadingArguments(FILES, reading!))).toContain('"fps"')
  })

  it('is a description when no interval is given', () => {
    expect(videoReadingOf(FILES, open({ ref: refJson }))).toEqual({ kind: 'describe', ref: VIDEO })
  })

  it('is no reading for what the reader would refuse', () => {
    const refused: Record<string, JsonValue> = {
      'another command': open({ ref: refJson }, 'read'),
      'a path': open({ path: str('/w/cut.mp4') }),
      'a path and a ref': open({ path: str('/w/cut.mp4'), ref: refJson }),
      'a start without an end': open({ ref: refJson, start_seconds: num(1) }),
      'an end before the start': open({ ref: refJson, start_seconds: num(5), end_seconds: num(5) }),
      'a negative start': open({ ref: refJson, start_seconds: num(-1), end_seconds: num(5) }),
      'no modality': open({
        ref: refJson,
        start_seconds: num(0),
        end_seconds: num(5),
        modalities: { kind: 'array', items: [] },
      }),
      'an unknown modality': open({
        ref: refJson,
        start_seconds: num(0),
        end_seconds: num(5),
        modalities: { kind: 'array', items: [str('smell')] },
      }),
      'too fast': open({
        ref: refJson,
        start_seconds: num(0),
        end_seconds: num(5),
        frames: obj({ fps: num(31) }),
      }),
      'a half pixel': open({
        ref: refJson,
        start_seconds: num(0),
        end_seconds: num(5),
        frames: obj({ fps: num(1), size: obj({ width: num(0.5), height: num(2) }) }),
      }),
      'an unknown field': open({
        ref: refJson,
        start_seconds: num(0),
        end_seconds: num(5),
        speed: num(2),
      }),
      'modalities without an interval': open({
        ref: refJson,
        modalities: { kind: 'array', items: [str('audio')] },
      }),
    }
    for (const [what, args] of Object.entries(refused))
      expect(videoReadingOf(FILES, args), what).toBeNull()
  })
})

describe('the frame options of an interval that names none', () => {
  it('take about sixteen frames, at most two a second', () => {
    expect(defaultFrames(0, 4).fps).toBe(2)
    expect(defaultFrames(0, 32).fps).toBe(0.5)
    expect(defaultFrames(10, 26).fps).toBe(1)
  })

  it('are left out when only the sound is asked for', () => {
    expect(videoFragmentOf({ startSeconds: 0, endSeconds: 8, modalities: ['audio'] })).toEqual({
      startSeconds: 0,
      endSeconds: 8,
      modalities: ['audio'],
      frames: null,
    })
  })
})
