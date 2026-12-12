import type { Context } from '@deepseek-ai/cordis'
import { attachVideo } from '@omne-harness/media-tools'
import { fail } from '@omne-harness/operation-result'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { toolMediaStoreKey } from '@omne-harness/tool-cordis-contract/cordis'
import { TOOL_PRODUCT_OWNER } from '@omne-harness/tool-host-local'
import { videoReader, type VideoReader } from '@omne-harness/video'
import { z } from 'zod'
import { holdLiveCall } from './live-calls.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>

const positive = z.number().int().positive().max(2_147_483_647)
export const videoBindingConfig = z.strictObject({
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
export type VideoBindingConfig = z.output<typeof videoBindingConfig>

export const releaseVideoReader = (config: VideoBindingConfig | undefined): VideoReader | null =>
  config === undefined
    ? null
    : videoReader({ ffmpeg: config.ffmpeg, ffprobe: config.ffprobe }, config.budget)

/** A video is read from the media of the tenant of the call; its frames and sound are kept as products of the call. */
export function bindReleaseVideo(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
  reader: VideoReader | null,
): ToolExecutionScope {
  const holder = {
    owner: TOOL_PRODUCT_OWNER,
    work: parent.call,
    position: 'result',
    purpose: 'product',
  } as const
  const unhosted = (operation: string) =>
    fail({
      kind: 'unavailable',
      operation,
      reason: 'no provider keeps media on this host',
    } as const)
  return holdLiveCall(
    ctx,
    parent,
    attachVideo(scope, {
      reader,
      media: {
        async read({ ref }) {
          const store = ctx.get(toolMediaStoreKey)
          if (store === undefined) return unhosted('media.read')
          return store.read({ principal: parent.principal, tenant: parent.tenant, ref })
        },
        async put({ mediaType, bytes }) {
          const store = ctx.get(toolMediaStoreKey)
          if (store === undefined) return unhosted('media.put')
          const { principal } = parent
          return store.put({ principal, tenant: parent.tenant, holder, mediaType, bytes })
        },
      },
    }),
  )
}
