import type {
  ContentReference,
  ConverterEngine,
  EngineDeclaration,
  EngineInput,
  EngineOutput,
} from '@omne-harness/media-contract'
import { createTranscriber, type TranscriptionPorts } from './calling.ts'
import { stageSound } from './staging.ts'

export type SoundExtraction =
  | Readonly<{ kind: 'sound'; wav: Uint8Array }>
  | Extract<EngineOutput, { kind: 'inconvertible' }>
  | Readonly<{ kind: 'failed'; reason: 'unavailable' | 'error' }>

/** Takes the sound out of a video; the assembly gives it, so the engine decodes nothing itself. */
export type SoundExtractor = (
  media: EngineInput['media'],
  signal: AbortSignal,
) => Promise<SoundExtraction>

const SOUNDS = [
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'audio/flac',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/aac',
]
const VIDEOS = ['video/mp4', 'video/quicktime', 'video/webm']
/** What one transcription takes: the limit of the service, which counts a megabyte as a million bytes. */
const MAX_SOUND_BYTES = 25_000_000
const MAX_VIDEO_BYTES = 256 * 1024 * 1024
const DEFAULT_MODEL = 'qwen/qwen3-asr-0.6b'

const declarationOf = (
  name: string,
  accepts: readonly string[],
  maxBytes: number,
): EngineDeclaration => ({
  name,
  revision: '2',
  accepts,
  maxBytes,
  egress: { kind: 'remote', destination: 'openrouter.ai' },
  concurrency: 4,
  parameters: {
    type: 'object',
    properties: { model: { type: 'string' }, language: { type: 'string' } },
    additionalProperties: false,
  },
})

/** One recording through Model: the words of it, or why there are none. */
function transcription<P>(ports: TranscriptionPorts<P>) {
  const transcribe = createTranscriber(ports)
  return async (input: EngineInput<P>, sound: ContentReference): Promise<EngineOutput> => {
    const { model, language } = input.parameters
    const heard = await transcribe({
      access: input.access,
      model: typeof model === 'string' ? model : DEFAULT_MODEL,
      parameters: {
        sourceAudio: [sound],
        ...(typeof language === 'string' ? { language } : {}),
      },
      signal: input.signal,
    })
    if (heard.kind === 'failed') return heard
    const text = heard.text.trim()
    return text === '' ? { kind: 'inconvertible' } : { kind: 'converted', text, derived: [] }
  }
}

export function createTranscribeEngine<P>(ports: TranscriptionPorts<P>): ConverterEngine<P> {
  const transcribed = transcription(ports)
  return {
    declaration: declarationOf('voice.transcribe', SOUNDS, MAX_SOUND_BYTES),
    convert: input => transcribed(input, input.media.reference),
  }
}

/** The words of a video: its whole sound, taken out and staged, through the same call as a recording. */
export function createVideoTranscribeEngine<P>(
  ports: TranscriptionPorts<P>,
  extract: SoundExtractor,
): ConverterEngine<P> {
  const transcribed = transcription(ports)
  return {
    declaration: declarationOf('video.transcribe', VIDEOS, MAX_VIDEO_BYTES),
    async convert(input) {
      const sound = await extract(input.media, input.signal)
      if (sound.kind !== 'sound') return sound
      if (sound.wav.byteLength > MAX_SOUND_BYTES) return { kind: 'inconvertible' }
      const staged = await stageSound(ports.uploads(), input.access.tenant, sound.wav)
      return staged === null
        ? { kind: 'failed', reason: 'unavailable' }
        : transcribed(input, staged)
    },
  }
}
