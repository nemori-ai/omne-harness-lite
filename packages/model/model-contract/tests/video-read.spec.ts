import {
  type ContentBlock,
  judgeContentBlock,
  type ReferenceContentBlock,
} from '@omne-harness/content-block'
import { describe, expect, it } from 'vitest'
import { readVideoReadBlocks, videoReadHeader } from '@omne-harness/model-contract'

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
