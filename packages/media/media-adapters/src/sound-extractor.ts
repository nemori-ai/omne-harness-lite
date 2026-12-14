import type { InconvertibleReason } from '@omne-harness/content-block'
import type { VideoReader, VideoRefusal } from '@omne-harness/video'

type Media = Readonly<{ mediaType: string; bytes: number; open(): AsyncIterable<Uint8Array> }>

// Written in the shape of the sound extractor `video.transcribe` takes, without this member knowing the engine.
export type ExtractedSound =
  | Readonly<{ kind: 'sound'; wav: Uint8Array }>
  | Readonly<{ kind: 'inconvertible'; reason?: InconvertibleReason }>
  | Readonly<{ kind: 'failed'; reason: 'unavailable' | 'error' }>

const NO_WORDS: ExtractedSound = { kind: 'inconvertible', reason: 'no-text' }

/** A video the decoder cannot read, or whose sound is longer than it takes out, comes to nothing; the rest fail. */
function refusedAs(refusal: VideoRefusal): ExtractedSound {
  switch (refusal.kind) {
    case 'unreadable':
      return { kind: 'inconvertible', reason: 'damaged' }
    case 'too-large':
      return { kind: 'inconvertible' }
    default:
      return { kind: 'failed', reason: 'error' }
  }
}

async function whole(media: Media): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  for await (const part of media.open()) parts.push(part)
  return Buffer.concat(parts)
}

/** The whole sound of a video as WAV, taken out by the decoder: a video without sound has no words. */
export function createSoundExtractor(reader: VideoReader) {
  return async (media: Media, signal: AbortSignal): Promise<ExtractedSound> => {
    const bytes = await whole(media)
    const described = await reader.metadata(bytes, signal)
    if (described.kind === 'refused') return refusedAs(described.refusal)
    const { durationSeconds, hasAudio } = described.value
    if (!hasAudio) return NO_WORDS
    const request = { start: 0, end: durationSeconds, frames: null, audio: true }
    const read = await reader.read(bytes, request, signal)
    if (read.kind === 'refused') return refusedAs(read.refusal)
    const { audio } = read.value
    return audio === null ? NO_WORDS : { kind: 'sound', wav: audio.wav }
  }
}
