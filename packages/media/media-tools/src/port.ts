import type {
  ToolExecutionContext,
  ToolExecutionScope,
  ToolMediaSink,
} from '@omne-harness/tool-contract/provider'
import type { VideoReader } from '@omne-harness/video'

/** What the application binds to one call: the media of its tenant, held by the call, and the reader, or null when no ffmpeg was given. */
export type VideoSource = Readonly<{
  media: Pick<ToolMediaSink, 'read' | 'put'>
  reader: VideoReader | null
}>

const attachments = new WeakMap<AbortSignal, VideoSource>()

export const videoOf = (context: Pick<ToolExecutionContext, 'signal'>) =>
  attachments.get(context.signal)

export function attachVideo(scope: ToolExecutionScope, source: VideoSource): ToolExecutionScope {
  const { context } = scope
  attachments.set(context.signal, source)
  let finished: ReturnType<ToolExecutionScope['finish']> | undefined
  return {
    context,
    limits: scope.limits,
    finish(exit) {
      if (finished !== undefined) return finished
      if (attachments.get(context.signal) === source) attachments.delete(context.signal)
      finished = Promise.resolve().then(() => scope.finish(exit))
      return finished
    },
  }
}
