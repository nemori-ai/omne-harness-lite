import { expectTypeOf, it } from 'vitest'
import type {
  VideoFrameOptions,
  VideoMetadataAnswer,
  VideoReadCall,
  VideoReadResult,
} from '@omne-harness/model-contract'

it('a call is metadata or a read of an interval, its frames with their rate and an optional size and crop', () => {
  expectTypeOf<VideoReadCall['command']>().toEqualTypeOf<'metadata' | 'read'>()
  expectTypeOf<
    Extract<VideoReadCall, { command: 'read' }>['frames']
  >().toEqualTypeOf<VideoFrameOptions | null>()
  expectTypeOf<VideoFrameOptions['fps']>().toEqualTypeOf<number>()
  // @ts-expect-error a read names its interval
  const open: VideoReadCall = {
    command: 'read',
    video: { storage: 's', key: 'k', mediaType: 'video/mp4', bytes: '1', digest: 'd' },
  }
  void open
})

it('a result is the metadata, the frames and sound read, or words', () => {
  expectTypeOf<VideoReadResult['kind']>().toEqualTypeOf<'metadata' | 'read' | 'unread'>()
  expectTypeOf<
    Extract<VideoReadResult, { kind: 'metadata' }>['metadata']
  >().toEqualTypeOf<VideoMetadataAnswer>()
  expectTypeOf<VideoMetadataAnswer['hasAudio']>().toEqualTypeOf<boolean>()
})
