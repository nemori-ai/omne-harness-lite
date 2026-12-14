import {
  judgeContentBlock,
  type ContentBlock,
  type ContentReference,
  type ReferenceContentBlock,
  type SliceOrigin,
} from '@omne-harness/content-block'
import { videoFragmentOf, videoReadHeader, type VideoFragment } from '@omne-harness/model-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  ToolMediaProduct,
  ToolMediaReader,
  ToolMediaReadRefusal,
  ToolMediaSink,
  ToolPrimitiveFailure,
} from '@omne-harness/tool-contract/provider'
import type { ReadRequest, VideoRead, VideoReader, VideoRefusal } from '@omne-harness/video'

const VISIBLE = { toHuman: true, toModel: true }
type Picture = Readonly<{ timestampSeconds: number; block: ReferenceContentBlock }>

type Refused = Outcome<never, ToolMediaReadRefusal>
const refused = (status: ToolMediaReadRefusal['status'], reason: string, detail: string): Refused =>
  fail({ status, reason, detail })

function block(value: unknown): ContentBlock {
  const judged = judgeContentBlock(value)
  if ('rejected' in judged) throw new TypeError(`Invalid video block: ${judged.rejected}`)
  return judged.ok
}

function slice(kind: 'image' | 'voice', id: string, product: ToolMediaProduct, of: SliceOrigin) {
  const made = block({
    kind,
    id,
    visibility: VISIBLE,
    ref: product.ref,
    transcript: null,
    facts: product.facts,
    slice: of,
  })
  if (!('ref' in made)) throw new TypeError('a product block names its reference')
  return made
}

const header = (text: string) =>
  block({ kind: 'text', id: 'video.header', visibility: VISIBLE, text })

function decoderRefusal(refusal: VideoRefusal): Refused {
  switch (refusal.kind) {
    case 'invalid':
      return refused('rejected', 'invalid', refusal.reason)
    case 'outside':
      return refused(
        'rejected',
        'outside',
        `the video is ${String(refusal.durationSeconds)} seconds long`,
      )
    case 'too-large':
      return refused(
        'rejected',
        'too-large',
        `${refusal.reason}; ask for a shorter interval, fewer frames a second or smaller frames`,
      )
    case 'unreadable':
      return refused('rejected', 'unreadable', 'the video could not be decoded')
    case 'timeout':
      return refused('unavailable', 'timeout', 'reading took too long; ask for a shorter interval')
    case 'cancelled':
      return refused('cancelled', 'cancelled', '')
  }
}

/** Another tenant's medium, one that is not there and one being deleted all answer the same. */
function storeRefusal(failure: ToolPrimitiveFailure, what: string): Refused {
  if (failure.kind === 'unavailable' || failure.kind === 'unknown')
    return refused('unavailable', 'unstored', `${what}: ${failure.reason}`)
  if (failure.kind === 'cancelled') return refused('cancelled', 'cancelled', '')
  return refused('rejected', 'not-found', 'there is no such video of this tenant')
}

type Source = Readonly<{ media: Pick<ToolMediaSink, 'read' | 'put'>; decoder: VideoReader }>

/** The reader of one call: the media of its tenant, held by the call, and the decoder of the server. */
export function createVideoReader(source: Source): ToolMediaReader {
  const { media, decoder } = source

  async function bytesOf(
    ref: ContentReference,
  ): Promise<Outcome<Uint8Array, ToolMediaReadRefusal>> {
    const original = await media.read({ ref })
    if ('failure' in original) return storeRefusal(original.failure, 'the video was not read')
    if (!original.ok.mediaType.toLowerCase().startsWith('video/'))
      return refused('rejected', 'not-video', `the medium is ${original.ok.mediaType}`)
    return succeed(original.ok.bytes)
  }

  async function kept(mediaType: string, bytes: Uint8Array, what: string) {
    const stored = await media.put({ mediaType, bytes })
    return 'failure' in stored ? storeRefusal(stored.failure, `${what} was not kept`) : stored
  }

  async function pictures(read: VideoRead, of: ContentReference) {
    const made: Picture[] = []
    for (const [index, frame] of read.frames.entries()) {
      const stored = await kept('image/jpeg', frame.jpeg, 'a frame')
      if ('failure' in stored) return stored
      const at = { start: frame.timestampSeconds, end: frame.timestampSeconds }
      const block = slice('image', `video.frame.${String(index)}`, stored.ok, { of, at })
      made.push({ timestampSeconds: frame.timestampSeconds, block })
    }
    return succeed(made)
  }

  async function sound(read: VideoRead, of: ContentReference, fragment: VideoFragment) {
    const { audio } = read
    if (audio === null) return succeed(null)
    const stored = await kept('audio/wav', audio.wav, 'the sound')
    if ('failure' in stored) return stored
    const { facts } = stored.ok
    const end =
      facts.kind === 'voice'
        ? audio.startSeconds + facts.durationMs / 1000
        : Math.max(audio.startSeconds, fragment.endSeconds)
    const at = { start: audio.startSeconds, end }
    return succeed({
      startSeconds: audio.startSeconds,
      block: slice('voice', 'video.audio', stored.ok, { of, at }),
    })
  }

  return {
    async describe({ ref }, signal) {
      const bytes = await bytesOf(ref)
      if ('failure' in bytes) return bytes
      const answer = await decoder.metadata(bytes.ok, signal)
      if (answer.kind !== 'ok') return decoderRefusal(answer.refusal)
      return succeed([header(videoReadHeader({ kind: 'metadata', metadata: answer.value }))])
    },
    async read({ ref, fragment: asked }, signal) {
      const fragment = videoFragmentOf(asked)
      if (fragment === null)
        return refused(
          'rejected',
          'invalid',
          'the interval, the modalities or the frame options are not ones the reader takes',
        )
      const bytes = await bytesOf(ref)
      if ('failure' in bytes) return bytes
      const request: ReadRequest = {
        start: fragment.startSeconds,
        end: fragment.endSeconds,
        frames: fragment.frames,
        audio: fragment.modalities.includes('audio'),
      }
      const answer = await decoder.read(bytes.ok, request, signal)
      if (answer.kind !== 'ok') return decoderRefusal(answer.refusal)
      if (answer.value.frames.length === 0 && answer.value.audio === null)
        return refused('rejected', 'silent', 'the video has no sound')
      const frames = await pictures(answer.value, ref)
      if ('failure' in frames) return frames
      const audio = await sound(answer.value, ref, fragment)
      if ('failure' in audio) return audio
      return succeed([
        header(videoReadHeader({ kind: 'read', frames: frames.ok, audio: audio.ok })),
        ...frames.ok.map(each => each.block),
        ...(audio.ok === null ? [] : [audio.ok.block]),
      ])
    },
  }
}
