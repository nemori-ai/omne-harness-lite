import { videoReader, type VideoReader } from '@omne-harness/video'
import { z } from 'zod'

const positive = z.number().int().positive().max(2_147_483_647)

/** Where ffmpeg and ffprobe are and how much one read may take; the release reads videos only with it. */
export const videoDecoderConfig = z.strictObject({
  ffmpeg: z.string().min(1),
  ffprobe: z.string().min(1),
  budget: z.strictObject({
    maxConcurrent: positive,
    maxVideoBytes: positive,
    maxFrames: positive,
    maxFrameEdge: positive,
    maxAudioSeconds: positive,
    timeoutMs: positive,
  }),
})
export type VideoDecoderConfig = z.output<typeof videoDecoderConfig>

export const releaseVideoReader = (config: VideoDecoderConfig | undefined): VideoReader | null =>
  config === undefined
    ? null
    : videoReader({ ffmpeg: config.ffmpeg, ffprobe: config.ffprobe }, config.budget)
