import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolResult } from '@omne-harness/tool-contract'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import { createFilesAuthor, type FilesAuthorEnvironment } from '@omne-harness/tool-definitions'
import { filesConstruction, filesFixture, productOf, readerDouble } from './fixtures/files.ts'
import { runRaw, value } from './run-author.ts'

type Result = ToolResult<ToolMessageContentBlock>

const WAV = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4])
const MP4 = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 9, 9])
const REF = (mediaType: string, key = 'k-kept') => ({
  storage: 'media',
  key,
  mediaType,
  bytes: '10',
  digest: `sha256:${'e'.repeat(64)}`,
})
const INTERVAL = { start_seconds: 1, end_seconds: 3 }

function setup(options: Readonly<{ reader?: boolean; limits?: Record<string, number> }> = {}) {
  const fixture = filesFixture({
    '/w/talk.wav': WAV,
    '/w/talk.mp3': WAV,
    '/w/cut.mp4': MP4,
    '/w/notes.txt': 'n',
  })
  const double = readerDouble()
  const environment: FilesAuthorEnvironment =
    options.reader === false
      ? fixture.environment
      : { ...fixture.environment, reader: double.reader }
  const author = value(createFilesAuthor(filesConstruction(options.limits)))
  const open = async (args: Record<string, unknown>) =>
    (await runRaw(author, 'open', args, environment)) as Result
  return { fixture, double, open }
}

const shape = (result: Result) =>
  result.content.map(block => (block.kind === 'text' ? block.text : `<${block.kind}>`))

describe('Files open by path, as T3 has it', () => {
  it.each([
    ['/w/talk.wav', 'audio/wav'],
    ['/w/talk.mp3', 'audio/mpeg'],
  ])(
    'a recording %s: one line and a voice block that refers to what was stored',
    async (path, type) => {
      const { fixture, open } = await setup()
      const result = await open({ path })
      expect(fixture.puts.map(put => put.mediaType)).toEqual([type])
      expect(shape(result)).toEqual([
        `done Files open path="${path}" media_type=${type} bytes=${String(WAV.byteLength)}`,
        '<voice>',
      ])
      expect(result.content[1]).toMatchObject({
        kind: 'voice',
        ref: productOf(fixture.puts[0]!).ref,
      })
    },
  )

  it('a recording over the limit of open, without storing it', async () => {
    const { fixture, open } = await setup({ limits: { openMaxBytes: WAV.byteLength - 1 } })
    expect(shape(await open({ path: '/w/talk.wav' }))).toEqual([
      `rejected reason=over-budget path="/w/talk.wav" the recording is larger than ${String(WAV.byteLength - 1)} bytes`,
    ])
    expect(fixture.puts).toEqual([])
  })

  it('a video with no interval: its description first, then the video it kept', async () => {
    const { fixture, double, open } = await setup()
    const result = await open({ path: '/w/cut.mp4' })
    const kept = productOf(fixture.puts[0]!)
    expect(shape(result)).toEqual(['{"length":12}', '<file>'])
    expect(result.content[1]).toMatchObject({ kind: 'file', name: 'cut.mp4', ref: kept.ref })
    expect(double.asked).toEqual([{ ref: kept.ref }])
  })

  it('a video with an interval: it keeps the video, then answers what the reader read of that part', async () => {
    const { fixture, double, open } = await setup()
    const frames = { fps: 2, size: { width: 4, height: 3 } }
    const result = await open({ path: '/w/cut.mp4', ...INTERVAL, modalities: ['frames'], frames })
    expect(shape(result)).toEqual(['{"frames":[]}'])
    expect(double.asked).toEqual([
      {
        ref: productOf(fixture.puts[0]!).ref,
        fragment: { startSeconds: 1, endSeconds: 3, modalities: ['frames'], frames },
      },
    ])
  })

  it('a video with an interval on a server that reads no video: no-decoder, and nothing is stored', async () => {
    const { fixture, open } = await setup({ reader: false })
    expect(shape(await open({ path: '/w/cut.mp4', ...INTERVAL }))[0]).toMatch(
      /^unavailable reason=no-decoder /u,
    )
    expect(fixture.puts).toEqual([])
  })

  it('an interval of a recording: refused, since only a video has one', async () => {
    const { fixture, open } = await setup()
    expect(shape(await open({ path: '/w/talk.wav', ...INTERVAL }))).toEqual([
      'rejected reason=invalid path="/w/talk.wav" an interval is read only from a video',
    ])
    expect(fixture.puts).toEqual([])
  })

  it('a file of another kind: not-media, naming what open takes', async () => {
    const { fixture, open } = await setup()
    expect(shape(await open({ path: '/w/notes.txt' }))).toEqual([
      'rejected reason=not-media path="/w/notes.txt" open takes PNG, JPEG or WebP pictures, WAV or MP3 recordings, and MP4, M4V, MOV or WebM videos',
    ])
    expect(fixture.puts).toEqual([])
  })
})

describe('Files open by content reference, as T3 has it', () => {
  it.each(['image/png', 'audio/wav'])(
    'a %s the tenant keeps: held for this call, answered as the same reference, no bytes copied',
    async type => {
      const { fixture, open } = await setup()
      const ref = REF(type)
      fixture.held.set(ref.key, succeed(productOf({ mediaType: type, bytes: new Uint8Array(10) })))
      const result = await open({ ref })
      expect(shape(result)).toEqual([
        `done Files open media_type=${type} bytes=10`,
        type.startsWith('audio/') ? '<voice>' : '<image>',
      ])
      expect(fixture.puts).toEqual([])
    },
  )

  it('a video with no interval: only its description, since the caller holds the video already', async () => {
    const { fixture, double, open } = await setup()
    const ref = REF('video/mp4')
    expect(shape(await open({ ref }))).toEqual(['{"length":12}'])
    expect(double.asked).toEqual([{ ref }])
    expect(fixture.puts).toEqual([])
  })

  it('a video with an interval: what the reader read, with the frame options it was given', async () => {
    const { double, open } = await setup()
    const ref = REF('video/quicktime')
    expect(shape(await open({ ref, ...INTERVAL, frames: { fps: 1 } }))).toEqual(['{"frames":[]}'])
    expect(double.asked).toEqual([
      { ref, fragment: { startSeconds: 1, endSeconds: 3, frames: { fps: 1 } } },
    ])
  })

  it.each([{}, INTERVAL])('a video on a server that reads no video: no-decoder', async interval => {
    const { open } = await setup({ reader: false })
    expect(shape(await open({ ref: REF('video/webm'), ...interval }))[0]).toMatch(
      /^unavailable reason=no-decoder /u,
    )
  })

  it("another tenant's medium, one not there and one being deleted all answer not-found", async () => {
    const { fixture, open } = await setup()
    fixture.held.set(
      'k-other',
      fail({ kind: 'invalid', reason: 'the reference names another tenant' }),
    )
    fixture.held.set(
      'k-deleting',
      fail({ kind: 'conflict', reason: 'the medium is being deleted' }),
    )
    const answers = await Promise.all(
      ['k-other', 'k-gone', 'k-deleting'].map(async key =>
        shape(await open({ ref: REF('image/png', key) })),
      ),
    )
    expect(new Set(answers.map(each => JSON.stringify(each)))).toEqual(
      new Set([
        JSON.stringify(['rejected reason=not-found there is no such medium of this tenant']),
      ]),
    )
  })

  it('says when the store did not answer, instead of not-found', async () => {
    const { fixture, open } = await setup()
    fixture.held.set(
      'k-down',
      fail({ kind: 'unavailable', operation: 'hold', reason: 'no provider' }),
    )
    expect(shape(await open({ ref: REF('audio/mpeg', 'k-down') }))).toEqual([
      'unavailable the medium was not held: no provider',
    ])
  })

  it('a medium of another type: not-media', async () => {
    const { open } = await setup()
    expect(shape(await open({ ref: REF('application/pdf') }))[0]).toMatch(
      /^rejected reason=not-media the medium is application\/pdf; open takes /u,
    )
  })

  it('an interval of a picture: refused, since only a video has one', async () => {
    const { open } = await setup()
    expect(shape(await open({ ref: REF('image/webp'), ...INTERVAL }))).toEqual([
      'rejected reason=invalid an interval is read only from a video',
    ])
  })
})

describe('what open answers for the reader and for arguments it cannot take', () => {
  it('writes a refusal of the reader as status, reason and detail; a cancelled read as cancelled', async () => {
    const { double, open } = await setup()
    double.answers.read = fail({
      status: 'rejected',
      reason: 'outside',
      detail: 'the video is 12 seconds long',
    })
    double.answers.describe = fail({ status: 'cancelled', reason: 'cancelled', detail: '' })
    const ref = REF('video/mp4')
    expect(shape(await open({ ref, ...INTERVAL }))).toEqual([
      'rejected reason=outside the video is 12 seconds long',
    ])
    expect(shape(await open({ ref }))).toEqual(['cancelled'])
  })

  it.each([
    [
      'both a path and a ref',
      { path: '/w/cut.mp4', ref: REF('video/mp4') },
      'give exactly one of path and ref',
    ],
    ['neither', {}, 'give exactly one of path and ref'],
    [
      'a start without an end',
      { ref: REF('video/mp4'), start_seconds: 1 },
      'start_seconds and end_seconds go together',
    ],
    [
      'frames without an interval',
      { ref: REF('video/mp4'), frames: { fps: 1 } },
      'start_seconds and end_seconds go together',
    ],
  ])('%s: invalid, and nothing is read', async (_what, args, words) => {
    const { double, fixture, open } = await setup()
    expect(shape(await open(args))[0]).toMatch(new RegExp(`^rejected reason=invalid ${words}`, 'u'))
    expect(double.asked).toEqual([])
    expect(fixture.puts).toEqual([])
  })
})
