import { expectTypeOf, it } from 'vitest'
import type {
  MediaReaderBinding,
  VideoFragment,
  VideoFragmentRequest,
  VideoFrameOptions,
  VideoMetadataAnswer,
  VideoModality,
  VideoReading,
  VideoReadResult,
} from '@omne-harness/model-contract'

it('a reading describes a video or reads one interval, whose frame options are set when frames are asked', () => {
  expectTypeOf<VideoReading['kind']>().toEqualTypeOf<'describe' | 'read'>()
  expectTypeOf<Extract<VideoReading, { kind: 'read' }>['fragment']>().toEqualTypeOf<VideoFragment>()
  expectTypeOf<VideoFragment['modalities']>().toEqualTypeOf<readonly VideoModality[]>()
  expectTypeOf<VideoFragment['frames']>().toEqualTypeOf<VideoFrameOptions | null>()
  expectTypeOf<MediaReaderBinding>().toEqualTypeOf<Readonly<{ tool: string; command: string }>>()
  const asked: VideoFragmentRequest = { startSeconds: 0, endSeconds: 8 }
  void asked
  // @ts-expect-error a reading names its video
  const bare: VideoReading = { kind: 'describe' }
  void bare
})

it('frame options carry their rate, and an optional size and crop', () => {
  expectTypeOf<VideoFrameOptions['fps']>().toEqualTypeOf<number>()
  // @ts-expect-error a read names its interval
  const open: VideoFragment = { modalities: ['frames'], frames: null }
  void open
})

it('a result is the metadata, the frames and sound read, or words', () => {
  expectTypeOf<VideoReadResult['kind']>().toEqualTypeOf<'metadata' | 'read' | 'unread'>()
  expectTypeOf<
    Extract<VideoReadResult, { kind: 'metadata' }>['metadata']
  >().toEqualTypeOf<VideoMetadataAnswer>()
  expectTypeOf<VideoMetadataAnswer['hasAudio']>().toEqualTypeOf<boolean>()
})
