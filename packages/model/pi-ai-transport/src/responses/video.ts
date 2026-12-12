import { createHash } from 'node:crypto'
import type { ContentBlock, ContentReference } from '@omne-harness/content-block'
import type { JsonValue } from '@omne-harness/json-text'
import {
  videoReadArguments,
  type LlmModelRequest,
  type VideoFrameOptions,
  type VideoMetadataAnswer,
  type VideoReadCall,
} from '@omne-harness/model-contract'
import { bool, finite, list, object, text } from '../chat-completions/json.ts'
import { mediaPlaces } from '../media.ts'
import { referenceKey } from '../media-fit.ts'
import type { VideoItemType } from './vocabulary.ts'

export type VideoCommand = VideoReadCall['command']

export const ITEM_TYPES: Readonly<Record<VideoCommand, VideoItemType>> = {
  read: 'video_read_call',
  metadata: 'video_metadata_call',
}

const ID_PREFIXES: Readonly<Record<VideoCommand, string>> = { read: 'vrc', metadata: 'vmc' }

export function commandOfItem(type: string): VideoCommand | null {
  if (type === ITEM_TYPES.read) return 'read'
  return type === ITEM_TYPES.metadata ? 'metadata' : null
}

export function isVideoReference(reference: ContentReference): boolean {
  return reference.mediaType.startsWith('video/')
}

export function videoOfBlock(block: ContentBlock): ContentReference | null {
  return block.kind === 'file' && 'ref' in block && isVideoReference(block.ref) ? block.ref : null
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

/** A call of the reader as the interface would have written it. */
export function derivedItem(call: VideoReadCall, callId: string): JsonValue {
  const head = {
    type: text(ITEM_TYPES[call.command]),
    id: text(itemIdOf(call.command, callId)),
    call_id: text(callId),
    execution: text('client'),
    video_id: text(videoIdOf(call.video)),
  }
  if (call.command === 'metadata') return object(head)
  return object({
    ...head,
    status: text('completed'),
    start_seconds: finite(call.startSeconds),
    end_seconds: finite(call.endSeconds),
    modalities: list(call.modalities.map(text)),
    frames: call.frames === null ? undefined : framesJson(call.frames),
  })
}

type Members = ReadonlyMap<string, JsonValue>

function membersOf(value: JsonValue | undefined): Members | null {
  return value?.kind === 'object'
    ? new Map(value.entries.map(entry => [entry.key, entry.value]))
    : null
}

function numberOf(members: Members | null, key: string): number | null {
  const value = members?.get(key)
  if (value?.kind !== 'number') return null
  const read = Number(value.lexeme)
  return Number.isFinite(read) ? read : null
}

function sizeOf(value: JsonValue | undefined): VideoFrameOptions['size'] {
  const members = membersOf(value)
  const width = numberOf(members, 'width')
  const height = numberOf(members, 'height')
  return width === null || height === null ? null : { width, height }
}

function cropOf(value: JsonValue | undefined): VideoFrameOptions['crop'] {
  const members = membersOf(value)
  const size = sizeOf(value)
  const x = numberOf(members, 'x')
  const y = numberOf(members, 'y')
  return size === null || x === null || y === null ? null : { x, y, ...size }
}

function framesOf(value: JsonValue | undefined): VideoFrameOptions | null {
  const members = membersOf(value)
  const fps = numberOf(members, 'fps')
  if (members === null || fps === null) return null
  return { fps, size: sizeOf(members.get('size')), crop: cropOf(members.get('crop')) }
}

function modalitiesOf(value: JsonValue | undefined): readonly ('frames' | 'audio')[] {
  if (value?.kind !== 'array') return []
  return value.items.flatMap(item =>
    item.kind === 'string' && (item.value === 'frames' || item.value === 'audio')
      ? [item.value]
      : [],
  )
}

function readOf(members: Members, video: ContentReference): VideoReadCall | null {
  const startSeconds = numberOf(members, 'start_seconds')
  const endSeconds = numberOf(members, 'end_seconds')
  if (startSeconds === null || endSeconds === null) return null
  return {
    command: 'read',
    video,
    startSeconds,
    endSeconds,
    modalities: modalitiesOf(members.get('modalities')),
    frames: framesOf(members.get('frames')),
  }
}

/** The arguments of the reader tool for a call the model made; a video it was not sent goes on by its id. */
export function callArguments(
  command: VideoCommand,
  item: JsonValue,
  table: ReadonlyMap<string, ContentReference>,
): JsonValue {
  const members = membersOf(item) ?? new Map<string, JsonValue>()
  const id = members.get('video_id')
  const videoId = id?.kind === 'string' ? id.value : ''
  const video = table.get(videoId)
  const call: VideoReadCall | null =
    video === undefined
      ? null
      : command === 'metadata'
        ? { command, video }
        : readOf(members, video)
  if (call !== null) return videoReadArguments(call)
  return object({ command: text(command), params: object({ video_id: text(videoId) }) })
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
