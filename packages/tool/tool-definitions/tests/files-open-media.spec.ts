import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolDefinition, ToolResult } from '@omne-harness/tool-contract'
import { toolUsageOf, type ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import { writeJsonText } from '@omne-harness/json-text'
import { createFilesAuthor, type FilesAuthorEnvironment } from '@omne-harness/tool-definitions'
import { filesConstruction, filesFixture, productOf, readerDouble } from './fixtures/files.ts'
import { runBlocks, value } from './run-author.ts'

const STOPPED = 'Stopped: the call was asked to stop before it did its work.'
const LATE = 'reading took too long; ask for a shorter interval'
const AN_INTERVAL =
  'open did not run: one thing to correct. start_seconds and end_seconds: an interval is read only from a video; leave these fields out.'
const NOT_KEPT =
  'open did not run: nothing is kept under this reference. Sending it again will not help. Instead: copy the reference whole from the receipt that gave it, digest included, or open the file by its path.'

type Result = ToolResult<ToolMessageContentBlock>

const WAV = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4])
const MP4 = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 9, 9])
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])
const REF = (mediaType: string, key = 'k-kept') => ({
  storage: 'media',
  key,
  mediaType,
  bytes: '10',
  digest: `sha256:${'e'.repeat(64)}`,
})
const INTERVAL = { start_seconds: 1, end_seconds: 3 }

type Setup = Readonly<{ reader?: boolean; sealed?: true; limits?: Record<string, number> }>
function setup(options: Setup = {}) {
  const fixture = filesFixture({
    '/w/talk.wav': WAV,
    '/w/talk.mp3': WAV,
    '/w/cut.mp4': MP4,
    '/w/cut.M4V': MP4,
    '/w/cut.mov': MP4,
    '/w/cut.webm': MP4,
    '/w/report.pdf': PDF,
    '/w/合同.docx': PDF,
    '/w/预算.XLSM': PDF,
    '/w/汇报.pptx': PDF,
    '/w/notes.txt': 'n',
  })
  const double = readerDouble()
  const environment: FilesAuthorEnvironment = {
    ...fixture.environment,
    ...(options.reader === false ? {} : { reader: double.reader }),
    ...(options.sealed === undefined ? {} : { sealed: options.sealed }),
  }
  const author = value(createFilesAuthor(filesConstruction(options.limits)))
  const open = (args: Record<string, unknown>) => runBlocks(author, 'open', args, environment)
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
      `open did not run: "/w/talk.wav" is larger than ${String(WAV.byteLength - 1)} bytes, the most that is opened. Sending it again will not help. Instead: open a smaller copy; with Shell among your tools, make one there.`,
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
    expect(double.asked).toStrictEqual([
      {
        ref: productOf(fixture.puts[0]!).ref,
        fragment: { startSeconds: 1, endSeconds: 3, modalities: ['frames'], frames },
      },
    ])
  })

  it('a video with an interval on a server that reads no video: no-decoder, and nothing is stored', async () => {
    const { fixture, open } = await setup({ reader: false })
    expect(shape(await open({ path: '/w/cut.mp4', ...INTERVAL }))[0]).toBe(
      'open did not run: this server reads no video. Sending it again will not help. Instead: the person who runs the server can set OMNE_FFMPEG and OMNE_FFPROBE; tell them.',
    )
    expect(fixture.puts).toEqual([])
  })

  it('an interval of a recording: refused, since only a video has one', async () => {
    const { fixture, open } = await setup()
    expect(shape(await open({ path: '/w/talk.wav', ...INTERVAL }))).toEqual([AN_INTERVAL])
    expect(fixture.puts).toEqual([])
  })

  it('a file of another kind: not-media, naming what open takes', async () => {
    const { fixture, open } = await setup()
    expect(shape(await open({ path: '/w/notes.txt' }))).toEqual([
      'open did not run: "/w/notes.txt" is not a kind of file that is opened: open takes PNG, JPEG or WebP pictures, WAV or MP3 recordings, PDF, Word, Excel and PowerPoint documents, and MP4, M4V, MOV or WebM videos. Sending it again will not help. Instead: Files read shows a text.',
    ])
    expect(fixture.puts).toEqual([])
  })
})

describe('Files open by content reference, as T3 has it', () => {
  it.each(['image/png', 'audio/wav', 'video/mp4', 'application/pdf'])(
    'a %s in a sealed place: refused, and no store or reader is asked for it',
    async type => {
      const { fixture, double, open } = setup({ sealed: true })
      const ref = REF(type)
      fixture.held.set(ref.key, succeed(productOf({ mediaType: type, bytes: new Uint8Array(10) })))
      expect(shape(await open({ ref }))).toEqual([
        'open did not run: this conversation answers other people, so nothing is opened or saved by a reference in it. Sending it again will not help. Instead: open a file of an attached workspace by its path.',
      ])
      expect(double.asked).toEqual([])
      expect(shape(await open({ path: '/w/talk.wav' }))[1]).toBe('<voice>')
    },
  )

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
    expect(double.asked).toStrictEqual([
      { ref, fragment: { startSeconds: 1, endSeconds: 3, frames: { fps: 1 } } },
    ])
  })

  it.each([{}, INTERVAL])('a video on a server that reads no video: no-decoder', async interval => {
    const { open } = await setup({ reader: false })
    expect(shape(await open({ ref: REF('video/webm'), ...interval }))[0]).toBe(
      'open did not run: this server reads no video. Sending it again will not help. Instead: the person who runs the server can set OMNE_FFMPEG and OMNE_FFPROBE; tell them.',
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
      new Set([JSON.stringify([NOT_KEPT])]),
    )
  })

  it('says when the store did not answer, instead of not-found', async () => {
    const { fixture, open } = await setup()
    fixture.held.set(
      'k-down',
      fail({ kind: 'unavailable', operation: 'hold', reason: 'no provider' }),
    )
    expect(shape(await open({ ref: REF('audio/mpeg', 'k-down') }))).toEqual([
      'open broke inside: the medium could not be read: no provider. This is a fault of the tool, not of your call. Nothing was done.',
    ])
  })

  it('a PDF by path or ref: one line and a file block that refers to what was stored or held', async () => {
    const { fixture, open } = await setup()
    const byPath = await open({ path: '/w/report.pdf' })
    expect(fixture.puts.map(put => put.mediaType)).toEqual(['application/pdf'])
    expect(shape(byPath)).toEqual([
      `done Files open path="/w/report.pdf" media_type=application/pdf bytes=${String(PDF.byteLength)}`,
      '<file>',
    ])
    const ref = REF('application/pdf')
    fixture.held.set(
      ref.key,
      succeed(productOf({ mediaType: 'application/pdf', bytes: new Uint8Array(10) })),
    )
    const byRef = await open({ ref })
    expect(shape(byRef)).toEqual(['done Files open media_type=application/pdf bytes=10', '<file>'])
  })

  it.each([
    ['合同.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['预算.XLSM', 'application/vnd.ms-excel.sheet.macroenabled.12'],
    ['汇报.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ])('an Office file %s by path or ref: kept as what it is, and named', async (name, mediaType) => {
    const { fixture, open } = await setup()
    const byPath = await open({ path: `/w/${name}` })
    expect(fixture.puts.map(put => put.mediaType)).toEqual([mediaType])
    expect(byPath.content[1]).toMatchObject({ kind: 'file', name })
    const ref = REF(mediaType)
    const kept = productOf({ mediaType, bytes: new Uint8Array(10) })
    fixture.held.set(ref.key, succeed(kept))
    const extension = name.slice(name.indexOf('.') + 1).toLowerCase()
    expect((await open({ ref })).content[1]).toMatchObject({ name: `document.${extension}` })
  })

  it('a medium of another type: not-media', async () => {
    const { open } = await setup()
    expect(shape(await open({ ref: REF('application/zip') }))[0]).toBe(
      'open did not run: the medium is application/zip, and that is not opened: open takes PNG, JPEG or WebP pictures, WAV or MP3 recordings, PDF, Word, Excel and PowerPoint documents, and MP4, M4V, MOV or WebM videos. Sending it again will not help. Instead: Files save writes it to a file, for programs to work on.',
    )
  })

  it('an interval of a picture: refused, since only a video has one', async () => {
    const { open } = await setup()
    expect(shape(await open({ ref: REF('image/webp'), ...INTERVAL }))).toEqual([AN_INTERVAL])
  })
})

describe('what open answers for the reader and for arguments it cannot take', () => {
  it('says what the reader refused of the interval; a cancelled read as stopped', async () => {
    const { double, open } = await setup()
    double.answers.read = fail({
      status: 'rejected',
      reason: 'outside',
      detail: 'the video is 12 seconds long',
    })
    double.answers.describe = fail({ status: 'cancelled', reason: 'cancelled', detail: '' })
    const ref = REF('video/mp4')
    expect(shape(await open({ ref, ...INTERVAL }))).toEqual([
      'open did not run: one thing to correct. the interval: the video is 12 seconds long.',
    ])
    expect(shape(await open({ ref }))).toEqual([STOPPED])
  })

  it.each([
    [
      'both a path and a ref',
      { path: '/w/cut.mp4', ref: REF('video/mp4') },
      'path and ref: one of the two says what to open; you gave both.',
    ],
    ['neither', {}, 'path and ref: one of the two says what to open; you gave neither.'],
    [
      'a start without an end',
      { ref: REF('video/mp4'), start_seconds: 1 },
      'end_seconds: it is missing; an interval of a video takes start and end.',
    ],
    [
      'frames without an interval',
      { ref: REF('video/mp4'), frames: { fps: 1 } },
      'start_seconds: it is missing; an interval of a video takes start and end.',
    ],
  ])('%s: invalid, and nothing is read', async (_what, args, words) => {
    const { double, fixture, open } = await setup()
    expect(shape(await open(args))[0]).toBe(`open did not run: one thing to correct. ${words}`)
    expect(double.asked).toEqual([])
    expect(fixture.puts).toEqual([])
  })
})

describe('what open reads as a picture, a recording or a video', () => {
  it.each([
    ['/w/a.png', 'picture'],
    ['/w/a.JPG', 'picture'],
    ['/w/a.jpeg', 'picture'],
    ['/w/a.webp', 'picture'],
    ['/w/talk.wav', 'recording'],
    ['/w/talk.mp3', 'recording'],
  ])('%s is a %s: an interval of it is refused', async path => {
    const { open } = await setup()
    expect(shape(await open({ path, ...INTERVAL }))).toEqual([AN_INTERVAL])
  })

  it.each([
    ['/w/cut.mp4', 'video/mp4'],
    ['/w/cut.M4V', 'video/mp4'],
    ['/w/cut.mov', 'video/quicktime'],
    ['/w/cut.webm', 'video/webm'],
  ])('%s is a video kept as %s', async (path, type) => {
    const { fixture, open } = await setup()
    await open({ path })
    expect(fixture.puts.map(put => put.mediaType)).toEqual([type])
  })

  it.each(['image/png', 'image/jpeg', 'image/webp', 'audio/wav', 'audio/x-wav', 'audio/mpeg'])(
    'a reference of %s is a picture or a recording: an interval of it is refused',
    async type => {
      const { open } = await setup()
      expect(shape(await open({ ref: REF(type), ...INTERVAL }))).toEqual([AN_INTERVAL])
    },
  )

  it('a reference of any video type is read as a video', async () => {
    const { double, open } = await setup()
    await open({ ref: REF('VIDEO/x-matroska') })
    expect(double.asked).toHaveLength(1)
  })
})

describe('the arguments open parses, as structure only', () => {
  const ref = REF('video/mp4')
  it.each([
    [
      'no modality',
      { modalities: [] },
      'modalities: it takes at least 1 items; you gave a list of 0.',
    ],
    [
      'a modality nobody knows',
      { modalities: ['smell'] },
      'modalities[0]: it takes one of "frames", "audio"; you gave "smell".',
    ],
    [
      'three modalities',
      { modalities: ['frames', 'audio', 'frames'] },
      'modalities: it takes at most 2 items; you gave a list of 3.',
    ],
    [
      'a modality that is a number',
      { modalities: [1] },
      'modalities[0]: it takes one of "frames", "audio"; you gave 1.',
    ],
    [
      'frame options that are words',
      { frames: 'fast' },
      'frames: it takes an object; you gave "fast".',
    ],
    [
      'frame options without a rate',
      { frames: {} },
      'frames.fps: it is missing; it takes a number.',
    ],
    [
      'a rate that is words',
      { frames: { fps: '2' } },
      'frames.fps: it takes a number; you gave "2".',
    ],
    [
      'a frame option nobody knows',
      { frames: { fps: 1, quality: 3 } },
      'frames.quality: there is no such field here; leave it out.',
    ],
    [
      'a size without a height',
      { frames: { fps: 1, size: { width: 2 } } },
      'frames.size.height: it is missing; it takes a whole number.',
    ],
    [
      'a size with a third side',
      { frames: { fps: 1, size: { width: 2, height: 2, depth: 2 } } },
      'frames.size.depth: there is no such field here; leave it out.',
    ],
    [
      'a height that is words',
      { frames: { fps: 1, size: { width: 2, height: '2' } } },
      'frames.size.height: it takes a whole number; you gave "2".',
    ],
    [
      'a crop with three sides',
      { frames: { fps: 1, crop: { x: 0, y: 0, width: 2 } } },
      'frames.crop.height: it is missing; it takes a whole number.',
    ],
    [
      'a start that is words',
      { start_seconds: '1', end_seconds: 3 },
      'start_seconds: it takes a number; you gave "1".',
    ],
    [
      'modalities that are no list',
      { modalities: 'frames' },
      'modalities: it takes a list; you gave "frames".',
    ],
    [
      'a known modality beside a number',
      { modalities: ['frames', 1] },
      'modalities[1]: it takes one of "frames", "audio"; you gave 1.',
    ],
    [
      'a known modality beside one nobody knows',
      { modalities: ['frames', 'smell'] },
      'modalities[1]: it takes one of "frames", "audio"; you gave "smell".',
    ],
    [
      'a size that is no object',
      { frames: { fps: 1, size: 2 } },
      'frames.size: it takes an object; you gave 2.',
    ],
    [
      'an unknown frame option shaped like a crop',
      { frames: { fps: 1, area: { x: 0, y: 0, width: 1, height: 1 } } },
      'frames.area: there is no such field here; leave it out.',
    ],
  ])('refuses %s before it runs', async (what, args, told) => {
    const { double, open } = await setup()
    expect(shape(await open({ ref, ...INTERVAL, ...args }))[0], what).toBe(
      `open did not run: one thing to correct. ${told}`,
    )
    expect(double.asked).toEqual([])
  })

  it('takes a modality twice, and frame options with every part, as they are given', async () => {
    const { double, open } = await setup()
    const frames = {
      fps: 30,
      size: { width: 4, height: 3 },
      crop: { x: 1, y: 2, width: 3, height: 4 },
    }
    await open({ ref, ...INTERVAL, modalities: ['audio', 'audio'], frames })
    expect(double.asked).toStrictEqual([
      { ref, fragment: { startSeconds: 1, endSeconds: 3, modalities: ['audio', 'audio'], frames } },
    ])
  })

  it('hands on only what the call gave: no frame options when it named none', async () => {
    const { double, open } = await setup()
    await open({ ref, ...INTERVAL, modalities: ['frames'] })
    expect(double.asked).toStrictEqual([
      { ref, fragment: { startSeconds: 1, endSeconds: 3, modalities: ['frames'] } },
    ])
  })

  it('refuses a rate past thirty before the reader is asked', async () => {
    const { double, open } = await setup()
    expect(shape(await open({ ref, ...INTERVAL, frames: { fps: 99 } }))[0]).toBe(
      'open did not run: one thing to correct. frames.fps: it takes at most 30; you gave 99.',
    )
    expect(double.asked).toEqual([])
  })

  it.each([
    ['an end without a start', { end_seconds: 3 }],
    ['modalities without an interval', { modalities: ['audio'] }],
  ])('%s: invalid, and nothing is read', async (_what, args) => {
    const { double, open } = await setup()
    expect(shape(await open({ ref, ...args }))[0]).toBe(
      'open did not run: one thing to correct. start_seconds: it is missing; an interval of a video takes start and end.',
    )
    expect(double.asked).toEqual([])
  })

  it('shows the model the shape of each new field in the usage of open', () => {
    const { facts } = value(createFilesAuthor(filesConstruction()))
    const definition = {
      ...facts,
      ...facts.implements,
      adoption: { owner: 'test', name: 'Files', revision: '1', digest: 'sha256:files' },
      name: 'Files',
      requiredCapabilities: [],
      programmable: true,
    } as unknown as ToolDefinition
    const usage = toolUsageOf(definition, 'open')
    if (typeof usage === 'string' || !('schema' in usage.parameters)) throw new Error(String(usage))
    const schema = JSON.parse(writeJsonText(usage.parameters.schema)) as {
      required: string[]
      properties: Record<string, unknown>
    }
    expect(schema.required).toEqual([])
    expect(schema.properties).toMatchObject({
      start_seconds: { type: 'number', minimum: 0 },
      end_seconds: { type: 'number', minimum: 0 },
      modalities: {
        type: 'array',
        minItems: 1,
        maxItems: 2,
        items: { type: 'string', enum: ['frames', 'audio'] },
      },
    })
    expect(schema.properties['frames']).toEqual({
      type: 'object',
      additionalProperties: false,
      required: ['fps'],
      properties: {
        fps: { type: 'number', exclusiveMinimum: 0, maximum: 30 },
        size: {
          type: 'object',
          additionalProperties: false,
          required: ['width', 'height'],
          properties: {
            width: { type: 'integer', minimum: 1 },
            height: { type: 'integer', minimum: 1 },
          },
        },
        crop: {
          type: 'object',
          additionalProperties: false,
          required: ['x', 'y', 'width', 'height'],
          properties: {
            x: { type: 'integer', minimum: 0 },
            y: { type: 'integer', minimum: 0 },
            width: { type: 'integer', minimum: 1 },
            height: { type: 'integer', minimum: 1 },
          },
        },
      },
    })
  })
})

describe('the rest of what open answers', () => {
  it('passes on what to ask instead when the reading took too long', async () => {
    const { double, open } = await setup()
    double.answers.describe = fail({ status: 'unavailable', reason: 'timeout', detail: LATE })
    expect(shape(await open({ ref: REF('video/mp4') }))).toEqual([
      'open did not run: reading took too long; ask for a shorter interval. Sending it again will not help.',
    ])
  })

  it.each([
    [
      { kind: 'unknown', operation: 'hold', reason: 'no answer' },
      'open broke inside: the medium could not be read: no answer. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [{ kind: 'cancelled', reason: 'stopped' }, STOPPED],
  ] as const)('says what the store answered a hold: %o', async (failure, line) => {
    const { fixture, open } = await setup()
    fixture.held.set('k-said', fail(failure))
    expect(shape(await open({ ref: REF('image/png', 'k-said') }))).toEqual([line])
  })
})
