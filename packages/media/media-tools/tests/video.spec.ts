import { readJsonText } from '@omne-harness/json-text'
import { readVideoReadBlocks } from '@omne-harness/model-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { createIndependentToolScope } from '@omne-harness/tool'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  commandArguments,
  commandCutsSlices,
  deriveDefinition,
} from '@omne-harness/tool-contract/provider'
import type { ReadRequest, VideoAnswer, VideoRead, VideoReader } from '@omne-harness/video'
import { describe, expect, it } from 'vitest'
import {
  attachVideo,
  createVideoAuthor,
  videoToolModule,
  type VideoSource,
} from '@omne-harness/media-tools'

const VIDEO = {
  storage: 'media',
  key: 'k-clip',
  mediaType: 'video/mp4',
  bytes: '9',
  digest: 'd'.repeat(64),
}
const METADATA = { durationSeconds: 12, width: 1920, height: 1080, sourceFps: 30, hasAudio: true }
const READ: VideoRead = {
  frames: [
    { timestampSeconds: 1, jpeg: new Uint8Array([1]) },
    { timestampSeconds: 1.5, jpeg: new Uint8Array([2, 2]) },
  ],
  audio: { startSeconds: 1, wav: new Uint8Array([3, 3, 3]) },
}

function json(value: unknown) {
  const read = readJsonText(JSON.stringify(value), {
    maxBytes: 65_536,
    maxDepth: 16,
    maxItems: 256,
    maxMembers: 64,
    maxStringLength: 4096,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}

function tool() {
  const created = createVideoAuthor(json({ resultMaxBytes: 65_536 }))
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const read = readToolRegistration(created.ok)
  if (read?.kind !== 'commands') throw new Error('commands')
  const definition = deriveDefinition(
    { asset: { name: 'Video', adoption: videoToolModule.executor }, requiredCapabilities: [] },
    created.ok.facts,
  )
  return { read, definition }
}

type Setup = Readonly<{
  reader?: VideoReader | null
  mediaType?: string
  missing?: boolean
  answer?: VideoAnswer<VideoRead>
}>

async function call(command: 'metadata' | 'read', params: unknown, setup: Setup = {}) {
  const { read, definition } = tool()
  const operation = read.operations.find(([name]) => name === command)?.[1]
  if (operation === undefined || operation.author.kind !== 'structured')
    throw new Error('structured')
  const text = JSON.stringify({ command, params })
  const cut = commandArguments(definition, command, {
    original: text,
    effective: text,
    complete: true,
  })
  if ('failure' in cut) return { failure: cut.failure, kept: [], asked: [] }
  const parsed = operation.author.parameters.parse(cut.ok)
  if ('failure' in parsed) return { failure: parsed.failure, kept: [], asked: [] }
  const kept: string[] = []
  const asked: ReadRequest[] = []
  const reader: VideoReader = {
    metadata: async () => ({ kind: 'ok', value: METADATA }),
    read: async (_bytes, request) => {
      asked.push(request)
      return setup.answer ?? { kind: 'ok', value: READ }
    },
  }
  const source: VideoSource = {
    reader: setup.reader === undefined ? reader : setup.reader,
    media: {
      async read({ ref }) {
        if (setup.missing === true || ref.key !== VIDEO.key)
          return fail({ kind: 'invalid', reason: 'the reference is not a medium of this tenant' })
        return succeed({ mediaType: setup.mediaType ?? 'video/mp4', bytes: new Uint8Array([9]) })
      },
      async put({ mediaType, bytes }) {
        kept.push(mediaType)
        const voice = mediaType.startsWith('audio/')
        return succeed({
          ref: {
            storage: 'media',
            key: `kept-${String(kept.length)}`,
            mediaType,
            bytes: String(bytes.byteLength),
            digest: 'e'.repeat(64),
          },
          facts: voice
            ? { kind: 'voice', durationMs: 500, sampleRate: 16000, channels: 1 }
            : { kind: 'image', widthPixels: 4, heightPixels: 3 },
        })
      },
    },
  }
  const created = createIndependentToolScope({
    signal: new AbortController().signal,
    limits: {
      authorBufferBytes: 65_536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65_536,
      authorWaitHistoryItems: 100,
    },
    process: null,
    waits: null,
  })
  if ('failure' in created) throw new Error('scope')
  const { context } = attachVideo(created.ok, source)
  const result = await operation.author.executor.execute(parsed.ok as never, null, context)
  return { result, kept, asked }
}

const contentOf = (result: unknown) => (result as { content: never[] }).content
const linesOf = (result: unknown) =>
  (result as { content: { kind: string; text?: string }[] }).content.flatMap(each =>
    each.kind === 'text' && each.text !== undefined ? [each.text] : [],
  )

const READ_PARAMS = {
  video: VIDEO,
  start_seconds: 1,
  end_seconds: 2,
  modalities: ['frames', 'audio'],
  frames: { fps: 2, size: { width: 4, height: 3 } },
}

describe('Video read', () => {
  it('keeps each frame and the sound as products of the call, and answers in the video-read layout with references only', async () => {
    const { result, kept, asked } = await call('read', READ_PARAMS)
    expect(asked).toEqual([
      {
        start: 1,
        end: 2,
        frames: { fps: 2, size: { width: 4, height: 3 }, crop: null },
        audio: true,
      },
    ])
    expect(kept).toEqual(['image/jpeg', 'image/jpeg', 'audio/wav'])
    const read = readVideoReadBlocks(contentOf(result))
    expect(read).toMatchObject({
      kind: 'read',
      frames: [{ timestampSeconds: 1 }, { timestampSeconds: 1.5 }],
      audio: { startSeconds: 1 },
    })
    for (const block of contentOf(result) as Record<string, unknown>[])
      expect(Object.keys(block).some(key => key === 'inline' || key === 'bytes')).toBe(false)
  })

  it('marks each frame and the sound as a media slice of the video read, with its time', async () => {
    const { result } = await call('read', READ_PARAMS)
    const slices = (contentOf(result) as Record<string, unknown>[]).flatMap(each =>
      'ref' in each ? [[each.kind, each.slice]] : [],
    )
    expect(slices).toEqual([
      ['image', { of: VIDEO, at: { start: 1, end: 1 } }],
      ['image', { of: VIDEO, at: { start: 1.5, end: 1.5 } }],
      ['voice', { of: VIDEO, at: { start: 1, end: 1.5 } }],
    ])
  })

  it('declares that read cuts media slices, so a model that cannot take one is not kept from reading', () => {
    const { definition } = tool()
    expect(commandCutsSlices(definition, 'read')).toBe(true)
    expect(commandCutsSlices(definition, 'metadata')).toBe(false)
  })

  it('asks for no frames when only the sound is asked for, and says so when the video is silent', async () => {
    const { asked } = await call('read', { ...READ_PARAMS, modalities: ['audio'] })
    expect(asked[0]?.frames).toBeNull()
    const silent = await call(
      'read',
      { ...READ_PARAMS, modalities: ['audio'] },
      { answer: { kind: 'ok', value: { frames: [], audio: null } } },
    )
    expect(linesOf(silent.result)).toEqual(['rejected reason=silent the video has no sound'])
  })

  it('says what the reader refused, in a line the model can act on', async () => {
    const { result } = await call('read', READ_PARAMS, {
      answer: { kind: 'refused', refusal: { kind: 'outside', durationSeconds: 12 } },
    })
    expect(linesOf(result)).toEqual(['rejected reason=outside the video is 12 seconds long'])
    const large = await call('read', READ_PARAMS, {
      answer: { kind: 'refused', refusal: { kind: 'too-large', reason: 'over 64 frames' } },
    })
    expect(linesOf(large.result)[0]).toMatch(
      /^rejected reason=too-large over 64 frames; ask for a shorter interval/u,
    )
  })

  it('refuses frames asked for without a rate, before it reads anything', async () => {
    const { result, asked } = await call('read', { ...READ_PARAMS, frames: undefined })
    expect(asked).toEqual([])
    expect(linesOf(result)).toEqual([
      'rejected reason=invalid frames are asked for: give frames.fps',
    ])
  })

  it('refuses parameters outside its schema', async () => {
    expect(await call('read', { ...READ_PARAMS, modalities: [] })).toHaveProperty('failure')
    expect(await call('read', { ...READ_PARAMS, start_seconds: -1 })).toHaveProperty('failure')
    expect(await call('read', { ...READ_PARAMS, frames: { fps: 0 } })).toHaveProperty('failure')
    expect(await call('read', { ...READ_PARAMS, video: { key: 'k' } })).toHaveProperty('failure')
  })
})

describe('Video metadata', () => {
  it('answers the header of the metadata', async () => {
    const { result } = await call('metadata', { video: VIDEO })
    expect(readVideoReadBlocks(contentOf(result))).toEqual({ kind: 'metadata', metadata: METADATA })
  })
})

describe('what Video cannot read', () => {
  it.each([
    ['a video of no medium of this tenant', { missing: true }, /^rejected reason=no-video/u],
    [
      'a medium that is no video',
      { mediaType: 'image/png' },
      /^rejected reason=not-video the medium is image\/png/u,
    ],
    ['a server given no ffmpeg', { reader: null }, /^unavailable reason=no-decoder/u],
  ] as const)('%s', async (_name, setup, line) => {
    for (const command of ['metadata', 'read'] as const) {
      const { result, kept } = await call(
        command,
        command === 'read' ? READ_PARAMS : { video: VIDEO },
        setup,
      )
      expect(linesOf(result)[0]).toMatch(line)
      expect(kept).toEqual([])
    }
  })
})
