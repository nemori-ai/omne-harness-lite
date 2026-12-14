import type {
  ConverterEngine,
  EngineAccess,
  EngineDeclaration,
  EngineInput,
  EngineOutput,
} from '@omne-harness/media-contract'

/** The key the assembly finds for whoever asks; the engine never learns where it is kept. */
export type TranscribeKey =
  | Readonly<{ kind: 'key'; value: string }>
  | Readonly<{ kind: 'missing' }>
  | Readonly<{ kind: 'unavailable' }>

export type TranscribeOptions = Readonly<{
  /** The transcription endpoint, such as `https://openrouter.ai/api/v1/audio/transcriptions`. */
  endpoint: string
  key(access: EngineAccess, signal: AbortSignal): Promise<TranscribeKey>
  fetch?: typeof fetch
}>

export type SoundExtraction =
  | Readonly<{ kind: 'sound'; wav: Uint8Array }>
  | Extract<EngineOutput, { kind: 'inconvertible' }>
  | Readonly<{ kind: 'failed'; reason: 'unavailable' | 'error' }>

/** Takes the sound out of a video; the assembly gives it, so the engine decodes nothing itself. */
export type SoundExtractor = (
  media: EngineInput['media'],
  signal: AbortSignal,
) => Promise<SoundExtraction>

export type VideoTranscribeOptions = TranscribeOptions & Readonly<{ extract: SoundExtractor }>

const FORMATS: Readonly<Record<string, string>> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/flac': 'flac',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
}
const VIDEOS = ['video/mp4', 'video/quicktime', 'video/webm']
const MIB = 1024 * 1024
const MAX_SOUND_BYTES = 25 * MIB
const DEFAULT_MODEL = 'qwen/qwen3-asr-0.6b'
/** A key that will not do, a bill not paid, a limit hit, a service down: another time may work. */
const UNAVAILABLE_STATUS = new Set([401, 402, 403, 429])
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH'])

const failed = (reason: 'unavailable' | 'error' | 'outcome-unknown'): EngineOutput => ({
  kind: 'failed',
  reason,
})

type Speech = Readonly<{ format: string; data: string }>

function declarationOf(
  endpoint: string,
  name: string,
  accepts: readonly string[],
  maxBytes: number,
): EngineDeclaration {
  return {
    name,
    revision: '1',
    accepts,
    maxBytes,
    egress: { kind: 'remote', destination: new URL(endpoint).hostname },
    concurrency: 4,
    parameters: {
      type: 'object',
      properties: { model: { type: 'string' }, language: { type: 'string' } },
      additionalProperties: false,
    },
  }
}

async function base64Of(input: EngineInput): Promise<string> {
  const parts: Buffer[] = []
  for await (const part of input.media.open()) parts.push(Buffer.from(part))
  return Buffer.concat(parts).toString('base64')
}

function bodyOf(parameters: EngineInput['parameters'], speech: Speech): string {
  const { model, language } = parameters
  return JSON.stringify({
    model: typeof model === 'string' ? model : DEFAULT_MODEL,
    input_audio: speech,
    ...(typeof language === 'string' ? { language } : {}),
  })
}

async function wordsOf(response: Response): Promise<EngineOutput> {
  const read = (await response.json().catch(() => undefined)) as { text?: unknown } | undefined
  if (typeof read?.text !== 'string') return failed('outcome-unknown')
  const text = read.text.trim()
  return text === '' ? { kind: 'inconvertible' } : { kind: 'converted', text, derived: [] }
}

function sentFailure(error: unknown, signal: AbortSignal): EngineOutput {
  if (signal.aborted) return failed('error')
  const cause = error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined
  const code = typeof cause?.code === 'string' ? cause.code : ''
  return failed(NOT_SENT.has(code) ? 'unavailable' : 'outcome-unknown')
}

/** One transcription request: the key first, then the speech, then the words. The time limit is the borrower's. */
function transcriber(options: TranscribeOptions) {
  const send = options.fetch ?? fetch
  return async (
    input: EngineInput,
    speech: () => Promise<Speech | EngineOutput>,
  ): Promise<EngineOutput> => {
    const key = await options.key(input.access, input.signal).catch(() => undefined)
    if (key?.kind !== 'key') return failed('unavailable')
    const heard = await speech()
    if ('kind' in heard) return heard
    try {
      const response = await send(options.endpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${key.value}`, 'content-type': 'application/json' },
        body: bodyOf(input.parameters, heard),
        signal: input.signal,
      })
      if (response.ok) return await wordsOf(response)
      await response.body?.cancel()
      const status = response.status
      return failed(UNAVAILABLE_STATUS.has(status) || status >= 500 ? 'unavailable' : 'error')
    } catch (error) {
      return sentFailure(error, input.signal)
    }
  }
}

export function createTranscribeEngine(options: TranscribeOptions): ConverterEngine {
  const transcribe = transcriber(options)
  return {
    declaration: declarationOf(
      options.endpoint,
      'voice.transcribe',
      Object.keys(FORMATS),
      MAX_SOUND_BYTES,
    ),
    convert: input =>
      transcribe(input, async () => ({
        format: FORMATS[input.media.mediaType] ?? 'wav',
        data: await base64Of(input),
      })),
  }
}

/** The words of a video: its whole sound, taken out, through the same request as a recording. */
export function createVideoTranscribeEngine(options: VideoTranscribeOptions): ConverterEngine {
  const transcribe = transcriber(options)
  return {
    declaration: declarationOf(options.endpoint, 'video.transcribe', VIDEOS, 256 * MIB),
    convert: input =>
      transcribe(input, async () => {
        const sound = await options.extract(input.media, input.signal)
        if (sound.kind !== 'sound') return sound
        if (sound.wav.byteLength > MAX_SOUND_BYTES) return { kind: 'inconvertible' }
        return { format: 'wav', data: Buffer.from(sound.wav).toString('base64') }
      }),
  }
}
