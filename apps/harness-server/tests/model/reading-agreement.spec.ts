import { describe, expect, it } from 'vitest'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import { createVideoReader } from '@omne-harness/media-adapters'
import { readVideoReadBlocks, videoReadingOf } from '@omne-harness/model-contract'
import { succeed } from '@omne-harness/operation-result'
import { createIndependentToolScope, executeTool } from '@omne-harness/tool'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { createFilesAuthor, type FilesAuthorEnvironment } from '@omne-harness/tool-definitions'
import { MEDIA_READER } from '../../src/model/families.ts'

/** This double is handed a product in one piece; pages are for publishing files. */
const piece = (bytes: Uint8Array | AsyncIterable<Uint8Array>): Uint8Array => {
  if (bytes instanceof Uint8Array) return bytes
  throw new Error('this double takes a product in one piece')
}

const LIMITS = {
  maxBytes: 65_536,
  maxDepth: 16,
  maxItems: 256,
  maxMembers: 64,
  maxStringLength: 4096,
  maxNumberLength: 32,
}
function json(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}

const ref = (mediaType: string) => ({
  storage: 'media',
  key: 'k-clip',
  mediaType,
  bytes: '9',
  digest: `sha256:${'d'.repeat(64)}`,
})
const media: FilesAuthorEnvironment['media'] = {
  put: async ({ mediaType, bytes }) =>
    succeed({
      ref: { ...ref(mediaType), key: `k-${String(piece(bytes).byteLength)}` },
      facts: mediaType.startsWith('audio/')
        ? { kind: 'voice', durationMs: 500, sampleRate: 16_000, channels: 1 }
        : { kind: 'image', widthPixels: 4, heightPixels: 3 },
    }),
  hold: async input =>
    succeed({ ref: input.ref, facts: { kind: 'image', widthPixels: 4, heightPixels: 3 } }),
  read: async input => succeed({ mediaType: input.ref.mediaType, bytes: new Uint8Array([9]) }),
}
const reader = createVideoReader({
  media,
  decoder: {
    metadata: async () => ({
      kind: 'ok',
      value: { durationSeconds: 12, width: 4, height: 3, sourceFps: 30, hasAudio: true },
    }),
    read: async (_bytes, request) => ({
      kind: 'ok',
      value: {
        frames:
          request.frames === null
            ? []
            : [{ timestampSeconds: request.start, jpeg: new Uint8Array([1]) }],
        audio: request.audio ? { startSeconds: request.start, wav: new Uint8Array([2]) } : null,
      },
    }),
  },
})
const environment = {
  media,
  reader,
  files: {} as FilesAuthorEnvironment['files'],
} as FilesAuthorEnvironment

const author = createFilesAuthor(
  json({
    resultMaxBytes: 32_768,
    publishMaxBytes: 65_536,
    openMaxBytes: 65_536,
    openVideoMaxBytes: 131_072,
    imageMaxWidth: 64,
    imageMaxHeight: 64,
    imageMaxDecodedBytes: 16_384,
    imageConcurrency: 1,
  }),
)
if ('failure' in author) throw new Error(JSON.stringify(author.failure))
const registration = readToolRegistration(author.ok)
if (registration?.kind !== 'commands') throw new Error('commands')
const open = registration.operations.find(([name]) => name === MEDIA_READER.command)?.[1]
if (open === undefined) throw new Error('open')

/** Whether Files answers these arguments with the layout of a reading. */
async function readsThem(args: JsonValue): Promise<boolean> {
  const text = JSON.stringify(JSON.parse(writeText(args)).params)
  const parsed = open!.author.parameters.parse({ original: text, effective: text, complete: true })
  if ('failure' in parsed) return false
  const scope = createIndependentToolScope({
    limits: {
      authorBufferBytes: 65_536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65_536,
      authorWaitHistoryItems: 100,
    },
    signal: new AbortController().signal,
    process: null,
    waits: null,
  })
  if ('failure' in scope) throw new Error('scope')
  const answer = await executeTool(parsed.ok, open!.author.executor, environment, scope.ok)
  if ('failure' in answer) return false
  return readVideoReadBlocks((answer.ok as { content: never[] }).content).kind !== 'unread'
}
const writeText = (value: JsonValue) => JSON.stringify(plain(value))
function plain(value: JsonValue): unknown {
  switch (value.kind) {
    case 'object':
      return Object.fromEntries(value.entries.map(entry => [entry.key, plain(entry.value)]))
    case 'array':
      return value.items.map(plain)
    case 'number':
      return Number(value.lexeme)
    case 'null':
      return null
    default:
      return value.value
  }
}

const INTERVALS = [
  {},
  { start_seconds: 1, end_seconds: 3 },
  { start_seconds: 3, end_seconds: 1 },
  { start_seconds: -1, end_seconds: 3 },
  { start_seconds: 1 },
]
const MODALITIES = [
  {},
  { modalities: ['frames'] },
  { modalities: ['audio'] },
  { modalities: ['audio', 'audio'] },
  { modalities: [] },
  { modalities: ['smell'] },
  { modalities: 'frames' },
]
const FRAMES = [
  {},
  { frames: { fps: 2 } },
  { frames: { fps: 40 } },
  { frames: { fps: 0 } },
  { frames: { fps: 1, size: { width: 4, height: 3 }, crop: { x: 0, y: 0, width: 2, height: 2 } } },
  { frames: { fps: 1, size: { width: 0.5, height: 2 } } },
  { frames: { fps: '2' } },
  { frames: { fps: 1, quality: 1 } },
]
const TYPES = ['video/mp4', 'image/png']

describe('the call a model projection reads as a reading is the call Files answers with a reading', () => {
  it('holds for every interval, modality list, frame options and type of reference', async () => {
    const disagree: string[] = []
    let readings = 0
    for (const interval of INTERVALS)
      for (const modalities of MODALITIES)
        for (const frames of FRAMES)
          for (const type of TYPES) {
            const args = json({
              command: MEDIA_READER.command,
              params: { ref: ref(type), ...interval, ...modalities, ...frames },
            })
            const projected = videoReadingOf(MEDIA_READER, args) !== null
            if (projected) readings += 1
            if (projected !== (await readsThem(args))) disagree.push(writeText(args))
          }
    expect(disagree).toEqual([])
    expect(readings).toBeGreaterThan(0)
  })
})
