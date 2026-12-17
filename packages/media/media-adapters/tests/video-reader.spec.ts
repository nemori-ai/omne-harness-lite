import { defaultFrames, readVideoReadBlocks, videoReadHeader } from '@omne-harness/model-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolMediaFragment, ToolPrimitiveFailure } from '@omne-harness/tool-contract/provider'
import type { ReadRequest, VideoAnswer, VideoMetadata, VideoRead } from '@omne-harness/video'
import { describe, expect, it } from 'vitest'
import { createVideoReader } from '@omne-harness/media-adapters'

/** This double is handed a product in one piece; pages are for publishing files. */
const piece = (bytes: Uint8Array | AsyncIterable<Uint8Array>): Uint8Array => {
  if (bytes instanceof Uint8Array) return bytes
  throw new Error('this double takes a product in one piece')
}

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
const FRAGMENT: ToolMediaFragment = {
  startSeconds: 1,
  endSeconds: 2,
  modalities: ['frames', 'audio'],
  frames: { fps: 2, size: { width: 4, height: 3 } },
}

type Setup = Readonly<{
  mediaType?: string
  stored?: ToolPrimitiveFailure
  kept?: ToolPrimitiveFailure
  soundKept?: ToolPrimitiveFailure
  soundAsFile?: true
  answer?: VideoAnswer<VideoRead>
  described?: VideoAnswer<VideoMetadata>
}>

function reader(setup: Setup = {}) {
  const kept: string[] = []
  const asked: ReadRequest[] = []
  const opened: unknown[] = []
  const created = createVideoReader({
    decoder: {
      metadata: async () => setup.described ?? { kind: 'ok', value: METADATA },
      read: async (_bytes, request) => {
        asked.push(request)
        return setup.answer ?? { kind: 'ok', value: READ }
      },
    },
    media: {
      async read(input) {
        opened.push(input)
        if (setup.stored !== undefined) return fail(setup.stored)
        return succeed({ mediaType: setup.mediaType ?? 'video/mp4', bytes: new Uint8Array([9]) })
      },
      async put({ mediaType, bytes }) {
        if (setup.kept !== undefined) return fail(setup.kept)
        if (setup.soundKept !== undefined && mediaType.startsWith('audio/'))
          return fail(setup.soundKept)
        kept.push(mediaType)
        const voice = mediaType.startsWith('audio/') && setup.soundAsFile !== true
        return succeed({
          ref: {
            storage: 'media',
            key: `kept-${String(kept.length)}`,
            mediaType,
            bytes: String(piece(bytes).byteLength),
            digest: 'e'.repeat(64),
          },
          facts: voice
            ? { kind: 'voice', durationMs: 500, sampleRate: 16000, channels: 1 }
            : { kind: 'image', widthPixels: 4, heightPixels: 3 },
        })
      },
    },
  })
  return { reader: created, kept, asked, opened }
}

describe('reading an interval of a video', () => {
  it('keeps each frame and the sound as products of the call, and answers in the video-read layout with references only', async () => {
    const { reader: read, kept, asked } = reader()
    const answer = await read.read({ ref: VIDEO, fragment: FRAGMENT })
    expect(asked).toEqual([
      {
        start: 1,
        end: 2,
        frames: { fps: 2, size: { width: 4, height: 3 }, crop: null },
        audio: true,
      },
    ])
    expect(kept).toEqual(['image/jpeg', 'image/jpeg', 'audio/wav'])
    if (!('ok' in answer)) throw new Error(JSON.stringify(answer.failure))
    expect(readVideoReadBlocks(answer.ok)).toMatchObject({
      kind: 'read',
      frames: [{ timestampSeconds: 1 }, { timestampSeconds: 1.5 }],
      audio: { startSeconds: 1 },
    })
    for (const block of answer.ok as unknown as Record<string, unknown>[])
      expect(Object.keys(block).some(key => key === 'inline' || key === 'bytes')).toBe(false)
  })

  it('marks each frame and the sound as a media slice of the video, with its time', async () => {
    const answer = await reader().reader.read({ ref: VIDEO, fragment: FRAGMENT })
    if (!('ok' in answer)) throw new Error('read')
    const slices = (answer.ok as unknown as Record<string, unknown>[]).flatMap(each =>
      'ref' in each ? [[each.kind, each.slice]] : [],
    )
    expect(slices).toEqual([
      ['image', { of: VIDEO, at: { start: 1, end: 1 } }],
      ['image', { of: VIDEO, at: { start: 1.5, end: 1.5 } }],
      ['voice', { of: VIDEO, at: { start: 1, end: 1.5 } }],
    ])
  })

  it('takes about sixteen frames, at most two a second, when no frame options are given', async () => {
    const { reader: read, asked } = reader()
    await read.read({ ref: VIDEO, fragment: { startSeconds: 0, endSeconds: 32 } })
    expect(asked[0]?.frames).toEqual(defaultFrames(0, 32))
  })

  it('asks for no frames when only the sound is asked for, and says so when the video is silent', async () => {
    const sound = { ...FRAGMENT, modalities: ['audio'] }
    const { reader: read, asked } = reader()
    await read.read({ ref: VIDEO, fragment: sound })
    expect(asked[0]?.frames).toBeNull()
    const silent = reader({ answer: { kind: 'ok', value: { frames: [], audio: null } } })
    expect(await silent.reader.read({ ref: VIDEO, fragment: sound })).toEqual(
      fail({ status: 'rejected', reason: 'silent', detail: 'the video has no sound' }),
    )
  })

  it('refuses an interval the reader does not take, before it reads anything', async () => {
    for (const fragment of [
      { ...FRAGMENT, frames: { fps: 0 } },
      { ...FRAGMENT, modalities: [] },
      { ...FRAGMENT, startSeconds: 3 },
      { ...FRAGMENT, modalities: ['audio'], frames: { fps: 31 } },
    ]) {
      const { reader: read, asked } = reader()
      const answer = await read.read({ ref: VIDEO, fragment })
      expect(answer).toMatchObject({ failure: { status: 'rejected', reason: 'invalid' } })
      expect(asked).toEqual([])
    }
  })

  it('says what the decoder refused, in words the model can act on', async () => {
    const outside = reader({
      answer: { kind: 'refused', refusal: { kind: 'outside', durationSeconds: 12 } },
    })
    expect(await outside.reader.read({ ref: VIDEO, fragment: FRAGMENT })).toEqual(
      fail({ status: 'rejected', reason: 'outside', detail: 'the video is 12 seconds long' }),
    )
    const large = reader({
      answer: { kind: 'refused', refusal: { kind: 'too-large', reason: 'over 64 frames' } },
    })
    expect(await large.reader.read({ ref: VIDEO, fragment: FRAGMENT })).toMatchObject({
      failure: {
        status: 'rejected',
        reason: 'too-large',
        detail: expect.stringMatching(/^over 64 frames; ask for a shorter interval/u),
      },
    })
    const late = reader({ answer: { kind: 'refused', refusal: { kind: 'timeout' } } })
    expect(await late.reader.read({ ref: VIDEO, fragment: FRAGMENT })).toMatchObject({
      failure: { status: 'unavailable', reason: 'timeout' },
    })
  })

  it('says the frames were not kept when the store does not keep them', async () => {
    const failing = reader({
      kept: { kind: 'unavailable', operation: 'media.put', reason: 'no provider' },
    })
    expect(await failing.reader.read({ ref: VIDEO, fragment: FRAGMENT })).toEqual(
      fail({
        status: 'unavailable',
        reason: 'unstored',
        detail: 'a frame was not kept: no provider',
      }),
    )
  })
})

describe('describing a video', () => {
  it('answers the header of the metadata', async () => {
    const answer = await reader().reader.describe({ ref: VIDEO })
    if (!('ok' in answer)) throw new Error('describe')
    expect(readVideoReadBlocks(answer.ok)).toEqual({ kind: 'metadata', metadata: METADATA })
  })
})

describe('what the reader cannot read', () => {
  it.each([
    [
      'a video of another tenant, gone or being deleted',
      { stored: { kind: 'invalid', reason: 'not this tenant' } },
      { status: 'rejected', reason: 'not-found', detail: 'there is no such video of this tenant' },
    ],
    [
      'a medium that is no video',
      { mediaType: 'image/png' },
      { status: 'rejected', reason: 'not-video', detail: 'the medium is image/png' },
    ],
    [
      'a store that does not answer',
      { stored: { kind: 'unknown', operation: 'media.read', reason: 'no answer' } },
      { status: 'unavailable', reason: 'unstored', detail: 'the video was not read: no answer' },
    ],
  ] as const)('%s', async (_name, setup, refusal) => {
    const { reader: read, kept } = reader(setup as Setup)
    expect(await read.describe({ ref: VIDEO })).toEqual(fail(refusal))
    expect(await read.read({ ref: VIDEO, fragment: FRAGMENT })).toEqual(fail(refusal))
    expect(kept).toEqual([])
  })
})

describe('every answer of the reader, exactly', () => {
  const frame = { timestampSeconds: 1, jpeg: new Uint8Array([1]) }
  const sound = { startSeconds: 1, wav: new Uint8Array([3]) }

  it('answers frames without sound, and sound without frames: neither is silent', async () => {
    const frames = await reader({
      answer: { kind: 'ok', value: { frames: [frame], audio: null } },
    }).reader.read({
      ref: VIDEO,
      fragment: FRAGMENT,
    })
    if (!('ok' in frames)) throw new Error('frames')
    expect(frames.ok.map(block => [block.kind, block.id])).toEqual([
      ['text', 'video.header'],
      ['image', 'video.frame.0'],
    ])
    const voice = await reader({
      answer: { kind: 'ok', value: { frames: [], audio: sound } },
    }).reader.read({
      ref: VIDEO,
      fragment: FRAGMENT,
    })
    if (!('ok' in voice)) throw new Error('voice')
    expect(voice.ok.map(block => [block.kind, block.id])).toEqual([
      ['text', 'video.header'],
      ['voice', 'video.audio'],
    ])
  })

  it('writes the header of the layout, and shows every block to the person and the model', async () => {
    const answer = await reader().reader.read({ ref: VIDEO, fragment: FRAGMENT })
    if (!('ok' in answer)) throw new Error('read')
    const [first, ...rest] = answer.ok
    const media = rest.flatMap(block => ('ref' in block ? [block] : []))
    expect(first).toEqual({
      kind: 'text',
      id: 'video.header',
      visibility: { toHuman: true, toModel: true },
      text: videoReadHeader({
        kind: 'read',
        frames: [
          { timestampSeconds: 1, block: media[0]! },
          { timestampSeconds: 1.5, block: media[1]! },
        ],
        audio: { startSeconds: 1, block: media[2]! },
      }),
    })
    for (const block of answer.ok)
      expect(block.visibility).toEqual({ toHuman: true, toModel: true })
  })

  it('reads the medium the reference names', async () => {
    const { reader: read, opened } = reader()
    await read.describe({ ref: VIDEO })
    expect(opened).toEqual([{ ref: VIDEO }])
  })

  it('ends the sound at the end of the interval when the store does not give its length', async () => {
    const answer = await reader({ soundAsFile: true }).reader.read({
      ref: VIDEO,
      fragment: FRAGMENT,
    })
    if (!('ok' in answer)) throw new Error('read')
    expect(answer.ok.at(-1)).toMatchObject({ kind: 'voice', slice: { at: { start: 1, end: 2 } } })
  })

  it('says the sound was not kept when the store keeps the frames only', async () => {
    const failing = reader({
      soundKept: { kind: 'unknown', operation: 'media.put', reason: 'no answer' },
    })
    expect(await failing.reader.read({ ref: VIDEO, fragment: FRAGMENT })).toEqual(
      fail({
        status: 'unavailable',
        reason: 'unstored',
        detail: 'the sound was not kept: no answer',
      }),
    )
  })

  it.each([
    [
      { kind: 'invalid', reason: 'the crop is outside the frame' },
      { status: 'rejected', reason: 'invalid', detail: 'the crop is outside the frame' },
    ],
    [
      { kind: 'unreadable' },
      { status: 'rejected', reason: 'unreadable', detail: 'the video could not be decoded' },
    ],
    [
      { kind: 'timeout' },
      {
        status: 'unavailable',
        reason: 'timeout',
        detail: 'reading took too long; ask for a shorter interval',
      },
    ],
    [{ kind: 'cancelled' }, { status: 'cancelled', reason: 'cancelled', detail: '' }],
  ] as const)(
    'maps the refusal %o of the decoder, for a read and for a description',
    async (refusal, said) => {
      const read = reader({ answer: { kind: 'refused', refusal } as VideoAnswer<VideoRead> })
      expect(await read.reader.read({ ref: VIDEO, fragment: FRAGMENT })).toEqual(fail(said))
      const described = reader({
        described: { kind: 'refused', refusal } as VideoAnswer<VideoMetadata>,
      })
      expect(await described.reader.describe({ ref: VIDEO })).toEqual(fail(said))
    },
  )

  it.each([
    [
      { kind: 'cancelled', reason: 'stopped' },
      { status: 'cancelled', reason: 'cancelled', detail: '' },
    ],
    [
      { kind: 'conflict', reason: 'being deleted' },
      { status: 'rejected', reason: 'not-found', detail: 'there is no such video of this tenant' },
    ],
  ] as const)('maps the store answering %o', async (stored, said) => {
    expect(await reader({ stored }).reader.describe({ ref: VIDEO })).toEqual(fail(said))
  })

  it('says why it refuses an interval it does not take', async () => {
    expect(
      await reader().reader.read({ ref: VIDEO, fragment: { ...FRAGMENT, endSeconds: 0 } }),
    ).toEqual(
      fail({
        status: 'rejected',
        reason: 'invalid',
        detail: 'the interval, the modalities or the frame options are not ones the reader takes',
      }),
    )
  })
})
