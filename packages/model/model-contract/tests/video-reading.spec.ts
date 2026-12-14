import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { JsonValue } from '@omne-harness/json-text'
import {
  defaultFrames,
  videoFragmentOf,
  videoReadingArguments,
  videoReadingOf,
  type MediaReaderBinding,
  type VideoFragmentRequest,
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

describe('the shape of an interval the reader takes, on both sides of every bound', () => {
  const span = { startSeconds: 0, endSeconds: 8 }
  const at = (frames: NonNullable<VideoFragmentRequest['frames']>) => ({
    ...span,
    modalities: ['frames'],
    frames,
  })
  const refused: Record<string, Parameters<typeof videoFragmentOf>[0]> = {
    'a start that is not finite': { startSeconds: Number.NaN, endSeconds: 8 },
    'an end that is not finite': { startSeconds: 0, endSeconds: Number.POSITIVE_INFINITY },
    'a negative start': { startSeconds: -0.5, endSeconds: 8 },
    'an end at the start': { startSeconds: 3, endSeconds: 3 },
    'no modality': { ...span, modalities: [] },
    'three modalities': { ...span, modalities: ['frames', 'audio', 'frames'] },
    'one unknown modality among known ones': { ...span, modalities: ['frames', 'smell'] },
    'no frames a second': at({ fps: 0 }),
    'a negative rate': at({ fps: -1 }),
    'a rate past thirty': at({ fps: 30.5 }),
    'a rate that is no number': at({ fps: Number.NaN }),
    'a width of none': at({ fps: 1, size: { width: 0, height: 4 } }),
    'a height of a fraction': at({ fps: 1, size: { width: 4, height: 1.5 } }),
    'a crop left of the frame': at({ fps: 1, crop: { x: -1, y: 0, width: 4, height: 4 } }),
    'a crop above the frame': at({ fps: 1, crop: { x: 0, y: -1, width: 4, height: 4 } }),
    'a crop half a pixel in': at({ fps: 1, crop: { x: 0, y: 0.5, width: 4, height: 4 } }),
    'a crop of no width': at({ fps: 1, crop: { x: 0, y: 0, width: 0, height: 4 } }),
    'a crop of no height': at({ fps: 1, crop: { x: 0, y: 0, width: 4, height: 0 } }),
    'frame options it refuses beside the sound alone': {
      ...span,
      modalities: ['audio'],
      frames: { fps: 30.5 },
    },
  }
  it.each(Object.entries(refused))('refuses %s', (_what, request) => {
    expect(videoFragmentOf(request)).toBeNull()
  })

  it('takes the least and the most of every bound', () => {
    const least = { x: 0, y: 0, width: 1, height: 1 }
    expect(videoFragmentOf(at({ fps: 30, size: { width: 1, height: 1 }, crop: least }))).toEqual({
      ...span,
      modalities: ['frames'],
      frames: { fps: 30, size: { width: 1, height: 1 }, crop: least },
    })
    expect(videoFragmentOf({ startSeconds: 0, endSeconds: 0.001 })?.endSeconds).toBe(0.001)
  })

  it('lists each modality once, frames first', () => {
    expect(videoFragmentOf({ ...span, modalities: ['audio', 'frames'] })?.modalities).toEqual([
      'frames',
      'audio',
    ])
    expect(videoFragmentOf({ ...span, modalities: ['audio', 'audio'] })?.modalities).toEqual([
      'audio',
    ])
  })
})

describe('arguments in a shape the reader does not take are no reading', () => {
  const interval = { ref: refJson, start_seconds: num(0), end_seconds: num(8) }
  const withFrames = (frames: JsonValue) => open({ ...interval, frames })
  const pair = (members: Record<string, JsonValue>) => obj(members)
  const refused: Record<string, JsonValue> = {
    'no params': obj({ command: str('open') }),
    'params that are no object': obj({ command: str('open'), params: str('x') }),
    'no command': obj({ params: obj({ ref: refJson }) }),
    'no ref': open({ start_seconds: num(0), end_seconds: num(8) }),
    'a ref with a sixth field': open({
      ref: obj({
        ...Object.fromEntries(Object.entries(VIDEO).map(([k, v]) => [k, str(v)])),
        x: str('y'),
      }),
    }),
    'an end without a start': open({ ref: refJson, end_seconds: num(8) }),
    'a start that is words': open({ ref: refJson, start_seconds: str('0'), end_seconds: num(8) }),
    'modalities that are no list': open({ ...interval, modalities: str('frames') }),
    'a modality that is a number': open({
      ...interval,
      modalities: { kind: 'array', items: [num(1)] },
    }),
    'frame options that are no object': withFrames(str('fast')),
    'frame options without a rate': withFrames(obj({})),
    'a rate that is words': withFrames(obj({ fps: str('2') })),
    'a frame option nobody knows': withFrames(obj({ fps: num(1), quality: num(3) })),
    'a size with a third side': withFrames(
      obj({ fps: num(1), size: pair({ width: num(2), height: num(2), depth: num(2) }) }),
    ),
    'a size without a height': withFrames(
      obj({ fps: num(1), size: pair({ width: num(2), d: num(2) }) }),
    ),
    'a width that is words': withFrames(
      obj({ fps: num(1), size: pair({ width: str('2'), height: num(2) }) }),
    ),
    'a size that is no object': withFrames(obj({ fps: num(1), size: num(2) })),
    'a crop with three sides': withFrames(
      obj({ fps: num(1), crop: pair({ x: num(0), y: num(0), width: num(2) }) }),
    ),
    'a crop whose x is words': withFrames(
      obj({ fps: num(1), crop: pair({ x: str('0'), y: num(0), width: num(2), height: num(2) }) }),
    ),
    'a crop whose y is missing': withFrames(
      obj({ fps: num(1), crop: pair({ x: num(0), z: num(0), width: num(2), height: num(2) }) }),
    ),
    'a crop whose width is words': withFrames(
      obj({ fps: num(1), crop: pair({ x: num(0), y: num(0), width: str('2'), height: num(2) }) }),
    ),
    'a crop whose height is missing': withFrames(
      obj({ fps: num(1), crop: pair({ x: num(0), y: num(0), width: num(2), h: num(2) }) }),
    ),
    'frame options without an interval': open({ ref: refJson, frames: obj({ fps: num(1) }) }),
    'frame options of another shape beside the sound alone': open({
      ...interval,
      modalities: { kind: 'array', items: [str('audio')] },
      frames: obj({ fps: num(1), size: pair({ width: num(2) }) }),
    }),
    'arguments that are no object': str('open'),
    'a reference to a picture': open({
      ref: obj({
        ...Object.fromEntries(Object.entries(VIDEO).map(([k, v]) => [k, str(v)])),
        mediaType: str('image/png'),
      }),
    }),
  }
  it.each(Object.entries(refused))('%s', (_what, args) => {
    expect(videoReadingOf(FILES, args)).toBeNull()
  })

  it('reads a full set of frame options', () => {
    const crop = pair({ x: num(1), y: num(2), width: num(3), height: num(4) })
    const size = pair({ width: num(5), height: num(6) })
    const reading = videoReadingOf(FILES, withFrames(obj({ fps: num(2), size, crop })))
    expect(reading?.kind === 'read' ? reading.fragment.frames : null).toEqual({
      fps: 2,
      size: { width: 5, height: 6 },
      crop: { x: 1, y: 2, width: 3, height: 4 },
    })
  })
})

describe('the frame options of an interval that names none', () => {
  it('take about sixteen frames, at most two a second', () => {
    expect(defaultFrames(0, 4).fps).toBe(2)
    expect(defaultFrames(0, 32).fps).toBe(0.5)
    expect(defaultFrames(10, 26).fps).toBe(1)
  })

  it('are left out when only the sound is asked for, even when the request gives some', () => {
    const sound = { startSeconds: 0, endSeconds: 8, modalities: ['audio'] }
    const expected = { ...sound, frames: null }
    expect(videoFragmentOf(sound)).toEqual(expected)
    expect(videoFragmentOf({ ...sound, frames: { fps: 1 } })).toEqual(expected)
  })
})
