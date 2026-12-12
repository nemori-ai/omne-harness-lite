import type {
  ContentBlock,
  ContentReference,
  ReferenceContentBlock,
} from '@omne-harness/content-block'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'

export type VideoFrameOptions = Readonly<{
  fps: number
  size: Readonly<{ width: number; height: number }> | null
  crop: Readonly<{ x: number; y: number; width: number; height: number }> | null
}>

/** What a model that reads video natively asks of one video: its metadata, or the frames and sound of an interval. */
export type VideoReadCall =
  | Readonly<{ command: 'metadata'; video: ContentReference }>
  | Readonly<{
      command: 'read'
      video: ContentReference
      startSeconds: number
      endSeconds: number
      modalities: readonly ('frames' | 'audio')[]
      frames: VideoFrameOptions | null
    }>

export type VideoMetadataAnswer = Readonly<{
  durationSeconds: number
  width: number
  height: number
  sourceFps: number
  hasAudio: boolean
}>

/** A result as a tool message holds it after its result part: a header, then the media it names. */
export type VideoReadResult =
  | Readonly<{ kind: 'metadata'; metadata: VideoMetadataAnswer }>
  | Readonly<{
      kind: 'read'
      frames: readonly Readonly<{ timestampSeconds: number; block: ReferenceContentBlock }>[]
      audio: Readonly<{ startSeconds: number; block: ReferenceContentBlock }> | null
    }>
  | Readonly<{ kind: 'unread'; text: string }>

type Json = JsonValue
const num = (value: number): Json => ({ kind: 'number', lexeme: String(value) })
const str = (value: string): Json => ({ kind: 'string', value })
const obj = (members: Readonly<Record<string, Json>>): Json => ({
  kind: 'object',
  entries: Object.entries(members).map(([key, value]) => ({ key, value })),
})

function referenceJson(ref: ContentReference): Json {
  return obj({
    storage: str(ref.storage),
    key: str(ref.key),
    mediaType: str(ref.mediaType),
    bytes: str(ref.bytes),
    digest: str(ref.digest),
  })
}

/** The arguments of a call as the tool that reads video takes them: its command, and its params. */
export function videoReadArguments(call: VideoReadCall): JsonValue {
  if (call.command === 'metadata')
    return obj({ command: str('metadata'), params: obj({ video: referenceJson(call.video) }) })
  const frames = call.frames
  const params: Record<string, Json> = {
    video: referenceJson(call.video),
    start_seconds: num(call.startSeconds),
    end_seconds: num(call.endSeconds),
    modalities: { kind: 'array', items: call.modalities.map(str) },
  }
  if (frames !== null)
    params['frames'] = obj({
      fps: num(frames.fps),
      ...(frames.size === null
        ? {}
        : { size: obj({ width: num(frames.size.width), height: num(frames.size.height) }) }),
      ...(frames.crop === null
        ? {}
        : {
            crop: obj({
              x: num(frames.crop.x),
              y: num(frames.crop.y),
              width: num(frames.crop.width),
              height: num(frames.crop.height),
            }),
          }),
    })
  return obj({ command: str('read'), params: obj(params) })
}

type Members = ReadonlyMap<string, Json>
const membersOf = (value: Json | undefined): Members | null =>
  value?.kind === 'object' ? new Map(value.entries.map(entry => [entry.key, entry.value])) : null
const numberOf = (members: Members | null, key: string): number | null => {
  const value = members?.get(key)
  return value?.kind === 'number' && Number.isFinite(Number(value.lexeme))
    ? Number(value.lexeme)
    : null
}
const textOf = (members: Members | null, key: string): string | null => {
  const value = members?.get(key)
  return value?.kind === 'string' ? value.value : null
}

function referenceOf(value: Json | undefined): ContentReference | null {
  const members = membersOf(value)
  const word = (field: string) => {
    const read = textOf(members, field)
    return read === null || read === '' ? null : read
  }
  const storage = word('storage')
  const key = word('key')
  const mediaType = word('mediaType')
  const bytes = word('bytes')
  const digest = word('digest')
  if (members?.size !== 5 || storage === null || key === null || mediaType === null) return null
  if (bytes === null || digest === null) return null
  return { storage, key, mediaType, bytes, digest }
}

function pairOf(members: Members | null, keys: readonly string[]): Record<string, number> | null {
  if (members === null) return null
  const out: Record<string, number> = {}
  for (const key of keys) {
    const value = numberOf(members, key)
    if (value === null) return null
    out[key] = value
  }
  return out
}

/** The call written in the arguments, or null when they are not a call of the tool that reads video. */
export function readVideoReadArguments(value: JsonValue): VideoReadCall | null {
  const top = membersOf(value)
  const command = textOf(top, 'command')
  const params = membersOf(top?.get('params'))
  const video = referenceOf(params?.get('video'))
  if (video === null) return null
  if (command === 'metadata') return { command, video }
  if (command !== 'read') return null
  const startSeconds = numberOf(params, 'start_seconds')
  const endSeconds = numberOf(params, 'end_seconds')
  const listed = params?.get('modalities')
  const modalities: ('frames' | 'audio')[] = []
  if (listed?.kind === 'array')
    for (const item of listed.items)
      if (item.kind === 'string' && (item.value === 'frames' || item.value === 'audio'))
        modalities.push(item.value)
  if (startSeconds === null || endSeconds === null || modalities.length === 0) return null
  const options = membersOf(params?.get('frames'))
  const fps = numberOf(options, 'fps')
  const size =
    options?.has('size') === true
      ? pairOf(membersOf(options.get('size')), ['width', 'height'])
      : null
  const crop =
    options?.has('crop') === true
      ? pairOf(membersOf(options.get('crop')), ['x', 'y', 'width', 'height'])
      : null
  const frames =
    options === null || fps === null
      ? null
      : {
          fps,
          size: size === null ? null : { width: size['width'] ?? 0, height: size['height'] ?? 0 },
          crop:
            crop === null
              ? null
              : {
                  x: crop['x'] ?? 0,
                  y: crop['y'] ?? 0,
                  width: crop['width'] ?? 0,
                  height: crop['height'] ?? 0,
                },
        }
  if (frames === null && modalities.includes('frames')) return null
  return { command, video, startSeconds, endSeconds, modalities, frames }
}

/** The header of a result: one line of JSON, in the words of the interface that asked for it. */
export function videoReadHeader(result: Exclude<VideoReadResult, { kind: 'unread' }>): string {
  if (result.kind === 'metadata') {
    const { durationSeconds, width, height, sourceFps, hasAudio } = result.metadata
    return JSON.stringify({
      metadata: {
        duration_seconds: durationSeconds,
        width,
        height,
        source_fps: sourceFps,
        has_audio: hasAudio,
      },
    })
  }
  return JSON.stringify({
    frames: result.frames.map(frame => ({ timestamp_seconds: frame.timestampSeconds })),
    audio: result.audio === null ? null : { start_seconds: result.audio.startSeconds },
  })
}

type Header =
  | Readonly<{ kind: 'metadata'; metadata: VideoMetadataAnswer }>
  | Readonly<{ kind: 'read'; frames: readonly number[]; audio: number | null }>

const HEADER_LIMITS = {
  maxBytes: 1_048_576,
  maxDepth: 8,
  maxItems: 16_384,
  maxMembers: 16,
  maxStringLength: 256,
  maxNumberLength: 32,
}

function headerOf(text: string): Header | null {
  const read = readJsonText(text, HEADER_LIMITS)
  const record = read.kind === 'ok' ? membersOf(read.value) : null
  if (record === null) return null
  const metadata = membersOf(record.get('metadata'))
  if (metadata !== null && record.size === 1) {
    const durationSeconds = numberOf(metadata, 'duration_seconds')
    const width = numberOf(metadata, 'width')
    const height = numberOf(metadata, 'height')
    const sourceFps = numberOf(metadata, 'source_fps')
    const hasAudio = metadata.get('has_audio')
    if (durationSeconds === null || width === null || height === null || sourceFps === null)
      return null
    if (hasAudio?.kind !== 'boolean') return null
    return {
      kind: 'metadata',
      metadata: { durationSeconds, width, height, sourceFps, hasAudio: hasAudio.value },
    }
  }
  const frames = record.get('frames')
  const audio = record.get('audio')
  if (frames?.kind !== 'array' || audio === undefined || record.size !== 2) return null
  const times: number[] = []
  for (const frame of frames.items) {
    const time = numberOf(membersOf(frame), 'timestamp_seconds')
    if (time === null) return null
    times.push(time)
  }
  if (audio.kind === 'null') return { kind: 'read', frames: times, audio: null }
  const start = numberOf(membersOf(audio), 'start_seconds')
  return start === null ? null : { kind: 'read', frames: times, audio: start }
}

/** The result a tool message holds after its result part; words between its media are skipped, anything else not in the layout is read as words. */
export function readVideoReadBlocks(blocks: readonly ContentBlock[]): VideoReadResult {
  const words = blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('\n')
  const [first, ...rest] = blocks
  const media = rest.filter(block => block.kind !== 'text')
  const header = first?.kind === 'text' ? headerOf(first.text) : null
  if (header === null) return { kind: 'unread', text: words }
  if (header.kind === 'metadata')
    return media.length === 0 ? header : { kind: 'unread', text: words }
  const referred = media.flatMap(block => ('ref' in block ? [block] : []))
  if (referred.length !== media.length) return { kind: 'unread', text: words }
  const images = referred.filter(block => block.kind === 'image')
  const voices = referred.filter(block => block.kind === 'voice')
  const expected = header.frames.length + (header.audio === null ? 0 : 1)
  if (images.length !== header.frames.length || voices.length !== expected - images.length)
    return { kind: 'unread', text: words }
  if (referred.slice(0, images.length).some(block => block.kind !== 'image'))
    return { kind: 'unread', text: words }
  return {
    kind: 'read',
    frames: images.map((block, index) => ({ timestampSeconds: header.frames[index] ?? 0, block })),
    audio:
      header.audio === null || voices[0] === undefined
        ? null
        : { startSeconds: header.audio, block: voices[0] },
  }
}
