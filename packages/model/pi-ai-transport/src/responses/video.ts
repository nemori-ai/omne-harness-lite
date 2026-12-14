import { createHash } from 'node:crypto'
import type { ContentReference } from '@omne-harness/content-block'
import type { JsonValue } from '@omne-harness/json-text'
import type {
  LlmModelRequest,
  MediaReaderBinding,
  VideoFrameOptions,
  VideoMetadataAnswer,
  VideoReading,
} from '@omne-harness/model-contract'
import { bool, finite, list, object, text } from '../chat-completions/json.ts'
import { mediaPlaces } from '../media.ts'
import { referenceKey } from '../media-fit.ts'
import { isVideoReference } from '../video-handle.ts'
import type { VideoItemType } from './vocabulary.ts'

export type VideoCommand = 'metadata' | 'read'

export const ITEM_TYPES: Readonly<Record<VideoCommand, VideoItemType>> = {
  read: 'video_read_call',
  metadata: 'video_metadata_call',
}

const ID_PREFIXES: Readonly<Record<VideoCommand, string>> = { read: 'vrc', metadata: 'vmc' }

export function commandOfItem(type: string): VideoCommand | null {
  if (type === ITEM_TYPES.read) return 'read'
  return type === ITEM_TYPES.metadata ? 'metadata' : null
}

/** The id a video goes by: the same for the same reference, in every request. */
export function videoIdOf(reference: ContentReference): string {
  const digest = createHash('sha256').update(referenceKey(reference)).digest('hex')
  return `v${digest.slice(0, 32)}`
}

export function videoTable(
  request: Pick<LlmModelRequest, 'system' | 'messages'>,
): ReadonlyMap<string, ContentReference> {
  const table = new Map<string, ContentReference>()
  for (const { reference } of mediaPlaces(request))
    if (isVideoReference(reference)) table.set(videoIdOf(reference), reference)
  return table
}

/** An item id for a call the reasoning state does not keep: the interface checks only its prefix. */
export function itemIdOf(command: VideoCommand, callId: string): string {
  const kept = callId.replace(/[^A-Za-z0-9]/g, '').slice(0, 60)
  return `${ID_PREFIXES[command]}_${kept === '' ? '0' : kept}`
}

function framesJson(frames: VideoFrameOptions): JsonValue {
  const { size, crop } = frames
  return object({
    fps: finite(frames.fps),
    size:
      size === null
        ? undefined
        : object({ width: finite(size.width), height: finite(size.height) }),
    crop:
      crop === null
        ? undefined
        : object({
            x: finite(crop.x),
            y: finite(crop.y),
            width: finite(crop.width),
            height: finite(crop.height),
          }),
  })
}

export const commandOf = (reading: VideoReading): VideoCommand =>
  reading.kind === 'describe' ? 'metadata' : 'read'

/** A reading of the reader as the interface would have written it, with the frame options it was read at. */
export function derivedItem(reading: VideoReading, callId: string): JsonValue {
  const command = commandOf(reading)
  const head = {
    type: text(ITEM_TYPES[command]),
    id: text(itemIdOf(command, callId)),
    call_id: text(callId),
    execution: text('client'),
    video_id: text(videoIdOf(reading.ref)),
  }
  if (reading.kind === 'describe') return object(head)
  const { fragment } = reading
  return object({
    ...head,
    status: text('completed'),
    start_seconds: finite(fragment.startSeconds),
    end_seconds: finite(fragment.endSeconds),
    modalities: list(fragment.modalities.map(text)),
    frames: fragment.frames === null ? undefined : framesJson(fragment.frames),
  })
}

const INTERVAL = ['start_seconds', 'end_seconds', 'modalities', 'frames'] as const
const inOrder = (entries: readonly { key: string; value: JsonValue }[]): JsonValue => ({
  kind: 'object',
  entries: [...entries],
})
const REFERENCE = ['storage', 'key', 'mediaType', 'bytes', 'digest'] as const
const referenceJson = (ref: ContentReference) =>
  inOrder(REFERENCE.map(key => ({ key, value: text(ref[key]) })))

/** The arguments of the reader for a call the model made, its interval as written, for the reader to judge; a video it was not sent goes on by its id. */
export function callArguments(
  command: VideoCommand,
  item: JsonValue,
  table: ReadonlyMap<string, ContentReference>,
  reader: MediaReaderBinding,
): JsonValue {
  const members =
    item.kind === 'object' ? new Map(item.entries.map(entry => [entry.key, entry.value])) : null
  const id = members?.get('video_id')
  const videoId = id?.kind === 'string' ? id.value : ''
  const video = table.get(videoId)
  const named =
    video === undefined
      ? { key: 'video_id', value: text(videoId) }
      : { key: 'ref', value: referenceJson(video) }
  const interval = command === 'read' ? INTERVAL : []
  const params = interval.flatMap(key => {
    const value = members?.get(key)
    return value === undefined ? [] : [{ key, value }]
  })
  return inOrder([
    { key: 'command', value: text(reader.command) },
    { key: 'params', value: inOrder([named, ...params]) },
  ])
}

export function metadataJson(metadata: VideoMetadataAnswer): JsonValue {
  return object({
    duration_seconds: finite(metadata.durationSeconds),
    width: finite(metadata.width),
    height: finite(metadata.height),
    source_fps: finite(metadata.sourceFps),
    has_audio: bool(metadata.hasAudio),
  })
}

// The interface refuses the words of a read longer than this (400, 2026-12-12): they are cut to fit.
const READ_WORDS_MAX = 2000

export function readWords(words: string): JsonValue {
  const characters = Array.from(words)
  if (characters.length <= READ_WORDS_MAX) return text(words)
  return text(`${characters.slice(0, READ_WORDS_MAX - 1).join('')}…`)
}

/** The answer to a call of the reader: a read always says completed, a metadata answer never does. */
export function outputItem(command: VideoCommand, callId: string, output: JsonValue): JsonValue {
  return object({
    type: text(`${ITEM_TYPES[command]}_output`),
    execution: text('client'),
    call_id: text(callId),
    status: command === 'read' ? text('completed') : undefined,
    output,
  })
}
