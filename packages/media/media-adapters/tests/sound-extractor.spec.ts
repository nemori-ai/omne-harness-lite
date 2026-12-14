import { describe, expect, it, vi } from 'vitest'
import type { VideoAnswer, VideoMetadata, VideoRead, VideoReader } from '@omne-harness/video'
import { createSoundExtractor } from '@omne-harness/media-adapters'

const VIDEO = new Uint8Array([1, 2, 3, 4])
const SOUND = new Uint8Array([82, 73, 70, 70])
const METADATA: VideoMetadata = {
  durationSeconds: 28.5,
  width: 1280,
  height: 720,
  sourceFps: 30,
  hasAudio: true,
}
const media = {
  mediaType: 'video/mp4',
  bytes: VIDEO.byteLength,
  async *open() {
    yield VIDEO.subarray(0, 2)
    yield VIDEO.subarray(2)
  },
}

function reader(
  described: VideoAnswer<VideoMetadata> = { kind: 'ok', value: METADATA },
  read: VideoAnswer<VideoRead> = {
    kind: 'ok',
    value: { frames: [], audio: { startSeconds: 0, wav: SOUND } },
  },
) {
  return {
    metadata: vi.fn(async () => described),
    read: vi.fn(async () => read),
  } satisfies VideoReader
}
const signal = new AbortController().signal

describe('the sound a video gives video.transcribe', () => {
  it('is the whole sound as WAV, read from all the bytes of the video with no frames', async () => {
    const decoder = reader()
    expect(await createSoundExtractor(decoder)(media, signal)).toEqual({
      kind: 'sound',
      wav: SOUND,
    })
    const [[described, describedBy]] = decoder.metadata.mock.calls as unknown as [
      [Uint8Array, AbortSignal],
    ]
    const [[read, request, readBy]] = decoder.read.mock.calls as unknown as [
      [Uint8Array, unknown, AbortSignal],
    ]
    expect([[...described], describedBy, [...read], readBy]).toEqual([
      [...VIDEO],
      signal,
      [...VIDEO],
      signal,
    ])
    expect(request).toEqual({ start: 0, end: 28.5, frames: null, audio: true })
  })

  it('comes to no words for a video without sound, and reads nothing', async () => {
    const decoder = reader({ kind: 'ok', value: { ...METADATA, hasAudio: false } })
    expect(await createSoundExtractor(decoder)(media, signal)).toEqual({
      kind: 'inconvertible',
      reason: 'no-text',
    })
    expect(decoder.read).not.toHaveBeenCalled()
  })

  it('comes to no words when the read gives no sound', async () => {
    const decoder = reader(undefined, { kind: 'ok', value: { frames: [], audio: null } })
    expect(await createSoundExtractor(decoder)(media, signal)).toEqual({
      kind: 'inconvertible',
      reason: 'no-text',
    })
  })

  it.each([
    [{ kind: 'unreadable' }, { kind: 'inconvertible', reason: 'damaged' }],
    [{ kind: 'too-large', reason: 'over 1200 s of sound' }, { kind: 'inconvertible' }],
    [{ kind: 'timeout' }, { kind: 'failed', reason: 'error' }],
    [{ kind: 'cancelled' }, { kind: 'failed', reason: 'error' }],
  ] as const)(
    'answers a decoder refusal %j as %j, whether of the facts or of the read',
    async (refusal, answer) => {
      const facts = createSoundExtractor(reader({ kind: 'refused', refusal }))
      expect(await facts(media, signal)).toEqual(answer)
      const sound = createSoundExtractor(reader(undefined, { kind: 'refused', refusal }))
      expect(await sound(media, signal)).toEqual(answer)
    },
  )
})
