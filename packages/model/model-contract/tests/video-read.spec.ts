import {
  type ContentBlock,
  judgeContentBlock,
  type ReferenceContentBlock,
} from '@omne-harness/content-block'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  readVideoReadArguments,
  readVideoReadBlocks,
  videoReadArguments,
  videoReadHeader,
  type VideoReadCall,
} from '@omne-harness/model-contract'

const shown = { toHuman: true, toModel: true }
const VIDEO = {
  storage: 's',
  key: 'k-video',
  mediaType: 'video/mp4',
  bytes: '100',
  digest: 'd'.repeat(64),
}
function block(value: unknown): ContentBlock {
  const judged = judgeContentBlock(value)
  if (!('ok' in judged)) throw new Error(`not a block: ${JSON.stringify(judged)}`)
  return judged.ok
}
function reference(value: unknown): ReferenceContentBlock {
  const judged = block(value)
  if (!('ref' in judged)) throw new Error('not a reference')
  return judged
}
const media = (kind: 'image' | 'voice', key: string) =>
  reference({
    kind,
    id: `b-${key}`,
    visibility: shown,
    ref: { ...VIDEO, key, mediaType: kind === 'image' ? 'image/jpeg' : 'audio/wav' },
    transcript: null,
  })
const text = (value: string) => block({ kind: 'text', id: 'h', visibility: shown, text: value })

const seconds = fc.integer({ min: 0, max: 36_000_000 }).map(ms => ms / 1000)
const pixels = fc.integer({ min: 1, max: 8192 })
const frameOptions = fc.record({
  fps: fc.constantFrom(0.5, 1, 2, 4, 30),
  size: fc.option(fc.record({ width: pixels, height: pixels }), { nil: null }),
  crop: fc.option(fc.record({ x: fc.nat(4096), y: fc.nat(4096), width: pixels, height: pixels }), {
    nil: null,
  }),
})
const interval = {
  command: fc.constant('read' as const),
  video: fc.constant(VIDEO),
  startSeconds: seconds,
  endSeconds: seconds,
}
const calls: fc.Arbitrary<VideoReadCall> = fc.oneof(
  fc.constant({ command: 'metadata', video: VIDEO } as const),
  fc.record({
    ...interval,
    modalities: fc.constantFrom(['frames'] as const, ['frames', 'audio'] as const),
    frames: frameOptions,
  }),
  fc.record({
    ...interval,
    modalities: fc.constant(['audio'] as const),
    frames: fc.option(frameOptions, { nil: null }),
  }),
)
const soundOnly = {
  command: 'read',
  video: VIDEO,
  startSeconds: 1,
  endSeconds: 2,
  modalities: ['audio'],
  frames: null,
} as const satisfies VideoReadCall

describe('the arguments of a video read', () => {
  it('read back as the call they were written from', () => {
    fc.assert(
      fc.property(calls, call => {
        expect(readVideoReadArguments(videoReadArguments(call))).toEqual(call)
      }),
    )
  })

  it('are the command and its params, the video as its five fields', () => {
    const call = readVideoReadArguments({
      kind: 'object',
      entries: [
        { key: 'command', value: { kind: 'string', value: 'metadata' } },
        {
          key: 'params',
          value: {
            kind: 'object',
            entries: [
              {
                key: 'video',
                value: {
                  kind: 'object',
                  entries: Object.entries(VIDEO).map(([key, value]) => ({
                    key,
                    value: { kind: 'string', value },
                  })),
                },
              },
            ],
          },
        },
      ],
    })
    expect(call).toEqual({ command: 'metadata', video: VIDEO })
  })

  it('read as no call when frames are asked for without their options, as the reader refuses them', () => {
    const asked = videoReadArguments({ ...soundOnly, modalities: ['frames', 'audio'] })
    expect(readVideoReadArguments(asked)).toBeNull()
  })

  it('read as no call when the command, the video or the interval is missing', () => {
    const written = videoReadArguments(soundOnly)
    if (written.kind !== 'object') throw new Error('not an object')
    const without = (key: string) => ({
      ...written,
      entries: written.entries.filter(entry => entry.key !== key),
    })
    expect(readVideoReadArguments(without('command'))).toBeNull()
    expect(readVideoReadArguments(without('params'))).toBeNull()
    expect(readVideoReadArguments({ kind: 'string', value: 'read' })).toBeNull()
  })
})

describe('the result of a video read', () => {
  it('reads back the frames in order with their times, and the sound with its start', () => {
    const first = media('image', 'f1')
    const second = media('image', 'f2')
    const voice = media('voice', 'a1')
    const header = videoReadHeader({
      kind: 'read',
      frames: [
        { timestampSeconds: 1, block: first },
        { timestampSeconds: 1.5, block: second },
      ],
      audio: { startSeconds: 1, block: voice },
    })
    expect(header).toBe(
      '{"frames":[{"timestamp_seconds":1},{"timestamp_seconds":1.5}],"audio":{"start_seconds":1}}',
    )
    expect(readVideoReadBlocks([text(header), first, second, voice])).toEqual({
      kind: 'read',
      frames: [
        { timestampSeconds: 1, block: first },
        { timestampSeconds: 1.5, block: second },
      ],
      audio: { startSeconds: 1, block: voice },
    })
  })

  it('reads past the words a later reader put after each medium, as the representation does with its reference lines', () => {
    const frame = media('image', 'f1')
    const voice = media('voice', 'a1')
    const header = videoReadHeader({
      kind: 'read',
      frames: [{ timestampSeconds: 2, block: frame }],
      audio: { startSeconds: 2, block: voice },
    })
    const note = (of: string) => text(`Content reference of the ${of} above: {}`)
    expect(
      readVideoReadBlocks([text(header), frame, note('image'), voice, note('voice recording')]),
    ).toEqual({
      kind: 'read',
      frames: [{ timestampSeconds: 2, block: frame }],
      audio: { startSeconds: 2, block: voice },
    })
    const metadata = { durationSeconds: 1, width: 2, height: 3, sourceFps: 4, hasAudio: false }
    const told = videoReadHeader({ kind: 'metadata', metadata })
    expect(readVideoReadBlocks([text(told), note('x')])).toEqual({ kind: 'metadata', metadata })
  })

  it('reads back the metadata', () => {
    const metadata = {
      durationSeconds: 12,
      width: 1920,
      height: 1080,
      sourceFps: 30,
      hasAudio: true,
    }
    const header = videoReadHeader({ kind: 'metadata', metadata })
    expect(readVideoReadBlocks([text(header)])).toEqual({ kind: 'metadata', metadata })
  })

  it.each([
    ['words alone', [text('the video could not be read')]],
    [
      'a header naming two frames over one image',
      [
        text('{"frames":[{"timestamp_seconds":1},{"timestamp_seconds":2}],"audio":null}'),
        media('image', 'f'),
      ],
    ],
    ['sound named but not there', [text('{"frames":[],"audio":{"start_seconds":0}}')]],
    [
      'metadata with media after it',
      [
        text(
          '{"metadata":{"duration_seconds":1,"width":1,"height":1,"source_fps":1,"has_audio":false}}',
        ),
        media('image', 'f'),
      ],
    ],
    [
      'sound before a frame',
      [
        text('{"frames":[{"timestamp_seconds":1}],"audio":{"start_seconds":1}}'),
        media('voice', 'a'),
        media('image', 'f'),
      ],
    ],
  ])('reads %s as words', (_name, blocks) => {
    expect(readVideoReadBlocks(blocks)).toMatchObject({ kind: 'unread' })
  })
})
