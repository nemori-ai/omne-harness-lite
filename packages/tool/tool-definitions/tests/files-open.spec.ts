import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { fail } from '@omne-harness/operation-result'
import type { ToolResult } from '@omne-harness/tool-contract'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import { createFilesAuthor } from '@omne-harness/tool-definitions'
import { filesConstruction, filesFixture, productOf } from './fixtures/files.ts'
import { runBlocks, runRaw, value } from './run-author.ts'

type Result = ToolResult<ToolMessageContentBlock>
type Format = 'png' | 'jpeg' | 'webp'

function picture(format: Format, width = 12, height = 8): Promise<Buffer> {
  const flat = { width, height, channels: 3 as const, background: { r: 200, g: 30, b: 30 } }
  return sharp({ create: flat }).toFormat(format).toBuffer()
}
type Made = Promise<string | Uint8Array>

/** A PNG whose container reads well and whose pixel data does not decode: the sum still matches. */
async function undecodable(): Promise<Buffer> {
  const copy = Buffer.from(await picture('png'))
  for (let offset = 8; offset + 12 <= copy.length;) {
    const size = copy.readUInt32BE(offset)
    if (copy.toString('ascii', offset + 4, offset + 8) === 'IDAT' && size > 0) {
      copy[offset + 8] = copy[offset + 8]! ^ 0xff
      copy.writeUInt32BE(
        crc32(copy.subarray(offset + 4, offset + 8 + size)) >>> 0,
        offset + 8 + size,
      )
      return copy
    }
    offset += 12 + size
  }
  throw new Error('fixture has no IDAT')
}

/** A PNG that declares two frames: the animation chunk goes in right after the header chunk. */
async function animatedPng(): Promise<Buffer> {
  const png = await picture('png')
  const header = 8 + 12 + png.readUInt32BE(8)
  const body = Buffer.concat([Buffer.from('acTL'), Buffer.from([0, 0, 0, 2, 0, 0, 0, 0])])
  const sized = Buffer.alloc(4)
  sized.writeUInt32BE(8)
  const sum = Buffer.alloc(4)
  sum.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([png.subarray(0, header), sized, body, sum, png.subarray(header)])
}

async function opened(
  files: Record<string, string | Uint8Array>,
  path: string,
  options: Readonly<{ limits?: Record<string, number>; directory?: string }> = {},
) {
  const fixture = filesFixture(files)
  const author = value(createFilesAuthor(filesConstruction(options.limits)))
  const environment =
    options.directory === undefined
      ? fixture.environment
      : { ...fixture.environment, directory: options.directory }
  const open = (at = path) => runBlocks(author, 'open', { path: at }, environment)
  return { fixture, open, result: await open() }
}

const textOf = (result: Result) =>
  result.content.map(block => (block.kind === 'text' ? block.text : `<${block.kind}>`)).join('|')

describe('Files open hands a static picture to the store of products', () => {
  it.each(['png', 'jpeg', 'webp'] as const)(
    'opens a %s: one line of text and one image block that refers to what was stored',
    async format => {
      const bytes = await picture(format)
      const { fixture, result } = await opened({ [`/shot.${format}`]: bytes }, `/shot.${format}`)
      expect(fixture.puts).toHaveLength(1)
      const [put] = fixture.puts
      expect(put?.mediaType).toBe(`image/${format}`)
      expect(Buffer.from(put?.bytes ?? []).equals(bytes)).toBe(true)
      const product = productOf(put!)
      expect(result).toEqual({
        content: [
          {
            kind: 'text',
            id: 'Files.open.text',
            visibility: { toHuman: true, toModel: true },
            text: `done Files open path="/shot.${format}" media_type=image/${format} width=12 height=8 bytes=${bytes.byteLength}`,
          },
          {
            kind: 'image',
            id: 'Files.open.image',
            visibility: { toHuman: true, toModel: true },
            ref: product.ref,
            transcript: null,
            facts: product.facts,
          },
        ],
        data: { kind: 'none' },
        original: { kind: 'none' },
        attachments: [],
      })
    },
  )

  it('resolves a relative path against the working directory of the call and says where it read', async () => {
    const { result } = await opened({ '/work/a.png': await picture('png') }, 'a.png', {
      directory: '/work',
    })
    expect(textOf(result)).toMatch(
      /^done Files open path="a\.png" resolved_path="\/work\/a\.png" media_type=image\/png .*\|<image>$/u,
    )
  })

  it('releases its place in the image budget after each open, stored or refused', async () => {
    const good = await picture('png')
    const { fixture, open } = await opened(
      { '/a.png': good, '/b.png': good, '/bad.png': 'text' },
      '/bad.png',
    )
    expect(textOf(await open('/a.png'))).toContain('|<image>')
    expect(textOf(await open('/b.png'))).toContain('|<image>')
    expect(fixture.puts).toHaveLength(2)
  })
})

describe('Files open refuses, stores nothing, and answers one line of text', () => {
  const refused = async (
    files: Record<string, string | Uint8Array>,
    path: string,
    limits?: Record<string, number>,
  ) => {
    const { fixture, result } = await opened(files, path, limits === undefined ? {} : { limits })
    expect(fixture.puts).toEqual([])
    expect(result.content).toHaveLength(1)
    return textOf(result)
  }

  it('a file that cannot be read: the refusal of the read, as read answers it', async () => {
    expect(await refused({}, '/missing.png')).toBe(
      'open did not run: there is nothing at "/missing.png". Sending it again will not help. Instead: list its folder with Files list, or look for the name with Files find.',
    )
  })

  it('a file over the byte limit of open, without looking inside it', async () => {
    const bytes = await picture('png')
    expect(
      await refused({ '/a.png': bytes }, '/a.png', { openMaxBytes: bytes.byteLength - 1 }),
    ).toBe(
      `open did not run: "/a.png" is larger than ${bytes.byteLength - 1} bytes, the most that is opened. Sending it again will not help. Instead: open a smaller copy; with Shell among your tools, make one there.`,
    )
    const exact = await opened({ '/a.png': bytes }, '/a.png', {
      limits: { openMaxBytes: bytes.byteLength },
    })
    expect(exact.fixture.puts).toHaveLength(1)
  })

  it.each([
    [
      'text that is no picture',
      async (): Made => 'just words',
      'open did not run: "/x.png" is not a picture, whatever its name says. Sending it again will not help. Instead: read shows a text.',
    ],
    [
      'an empty file',
      async (): Made => new Uint8Array(),
      'open did not run: "/x.png" is empty. Sending it again will not help.',
    ],
    [
      'a picture cut short',
      async (): Made => (await picture('png')).subarray(0, 40),
      'open did not run: "/x.png" is cut off, and cannot be shown. Sending it again will not help.',
    ],
    [
      'a picture whose pixels do not decode',
      (): Made => undecodable(),
      'open did not run: "/x.png" is damaged, and cannot be shown. Sending it again will not help.',
    ],
    [
      'an animated PNG, whose first frame is not taken',
      (): Made => animatedPng(),
      'open did not run: "/x.png" is animated. Sending it again will not help. Instead: save one frame of it as PNG first.',
    ],
    [
      'a picture wider than the budget',
      (): Made => picture('png', 65, 8),
      'open did not run: "/x.png" is too wide: at most 64x64 pixels are taken. Sending it again will not help. Instead: open a smaller copy; with Shell among your tools, make one there.',
    ],
    [
      'a picture taller than the budget',
      (): Made => picture('jpeg', 8, 65),
      'open did not run: "/x.png" is too tall: at most 64x64 pixels are taken. Sending it again will not help. Instead: open a smaller copy; with Shell among your tools, make one there.',
    ],
  ] as const)('%s', async (_, make, text) => {
    expect(await refused({ '/x.png': await make() }, '/x.png')).toBe(text)
  })

  it('a picture whose decoded size is over the budget', async () => {
    const bytes = await picture('webp', 60, 60)
    expect(
      await refused({ '/x.png': bytes }, '/x.png', { imageMaxDecodedBytes: 60 * 60 * 4 - 1 }),
    ).toBe(
      'open did not run: "/x.png" takes too much memory to show. Sending it again will not help. Instead: open a smaller copy; with Shell among your tools, make one there.',
    )
  })
})

describe('Files open decodes no more pictures at once than its construction says', () => {
  const together = async (imageConcurrency: number) => {
    const good = await picture('png')
    const fixture = filesFixture({ '/a.png': good, '/b.png': good })
    const author = value(createFilesAuthor(filesConstruction({ imageConcurrency })))
    const open = (path: string) => runBlocks(author, 'open', { path }, fixture.environment)
    const results = await Promise.all([open('/a.png'), open('/b.png')])
    return { texts: results.map(textOf), puts: fixture.puts.length }
  }

  it('one at a time: the second of two opens together waits for the first, and both are stored (#2404)', async () => {
    const { texts, puts } = await together(1)
    expect(texts.filter(text => text.endsWith('|<image>'))).toHaveLength(2)
    expect(puts).toBe(2)
  })

  it('two at a time: both are stored, and each may be as large as the budget of one picture', async () => {
    expect(await together(2)).toMatchObject({ puts: 2 })
    const { fixture, result } = await opened(
      { '/large.png': await picture('png', 60, 60) },
      '/large.png',
      {
        limits: { imageConcurrency: 2 },
      },
    )
    expect(textOf(result)).toContain('|<image>')
    expect(fixture.puts).toHaveLength(1)
  })
})

describe('Files open says what the store answered', () => {
  const answered = async (failure: Parameters<typeof fail>[0]) => {
    const fixture = filesFixture({ '/a.png': await picture('png') })
    fixture.stored.answer = () => fail(failure as never)
    const author = value(createFilesAuthor(fixture.config))
    const result = await runBlocks(author, 'open', { path: '/a.png' }, fixture.environment)
    expect(result.content).toHaveLength(1)
    expect(fixture.puts).toHaveLength(1)
    return textOf(result)
  }

  it('no store: unavailable, and nothing was stored', async () => {
    expect(
      await answered({ kind: 'unavailable', operation: 'media.put', reason: 'no provider' }),
    ).toBe(
      'open broke inside: "/a.png" could not be stored: no provider. This is a fault of the tool, not of your call. Nothing was done.',
    )
  })

  it('no answer: unknown, and it does not put the picture again', async () => {
    expect(await answered({ kind: 'unknown', operation: 'media.put', reason: 'no answer' })).toBe(
      'open: whether "/a.png" was stored is not known. Send the same call again, unchanged: what took effect is recalled, not done twice.',
    )
  })

  it('a reference from the store that is no content reference fails the call: no block is made of it', async () => {
    const fixture = filesFixture({ '/a.png': await picture('png') })
    fixture.stored.answer = put => {
      const product = productOf(put)
      return { ok: { ...product, ref: { ...product.ref, bytes: 'many' } } }
    }
    const author = value(createFilesAuthor(fixture.config))
    await expect(runRaw(author, 'open', { path: '/a.png' }, fixture.environment)).rejects.toThrow(
      /Invalid media block/u,
    )
  })

  it('a refusal of the store, with its reason', async () => {
    expect(await answered({ kind: 'too-large', reason: 'over the budget of the store' })).toBe(
      'open did not run: "/a.png" was not stored: over the budget of the store. Sending it again will not help.',
    )
  })
})

describe('Files open hands a video to the store of products, for the model to read', () => {
  const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(52)])

  it('opens a video by its name on a server that reads no video: one line that says so, and one file block named after the file', async () => {
    const { fixture, result } = await opened({ '/cut/final.mp4': MP4 }, '/cut/final.mp4')
    expect(fixture.puts.map(put => put.mediaType)).toEqual(['video/mp4'])
    expect(Buffer.from(fixture.puts[0]?.bytes ?? []).equals(MP4)).toBe(true)
    expect(textOf(result)).toBe(
      `done Files open path="/cut/final.mp4" media_type=video/mp4 bytes=${MP4.byteLength}; this server reads no video, so its length and size are not known|<file>`,
    )
    expect(result.content[1]).toEqual({
      kind: 'file',
      id: 'Files.open.video',
      name: 'final.mp4',
      visibility: { toHuman: true, toModel: true },
      ref: productOf(fixture.puts[0]!).ref,
      transcript: null,
      facts: productOf(fixture.puts[0]!).facts,
    })
  })

  it.each([
    ['/cut/final.MP4', 'video/mp4'],
    ['/cut/final.m4v', 'video/mp4'],
    ['/cut/final.mov', 'video/quicktime'],
    ['/cut/final.webm', 'video/webm'],
  ])('names the type of %s from its extension, as %s', async (path, mediaType) => {
    const { fixture } = await opened({ [path]: MP4 }, path)
    expect(fixture.puts.map(put => put.mediaType)).toEqual([mediaType])
  })

  it('reads no type from a file whose name only starts with a dot, and refuses it as no medium', async () => {
    const { fixture, result } = await opened({ '/cut/.mp4': MP4 }, '/cut/.mp4')
    expect(fixture.puts).toEqual([])
    expect(textOf(result)).toBe(
      'open did not run: "/cut/.mp4" is not a kind of file that is opened: open takes PNG, JPEG or WebP pictures, WAV or MP3 recordings, PDF, Word, Excel and PowerPoint documents, and MP4, M4V, MOV or WebM videos. Sending it again will not help. Instead: Files read shows a text.',
    )
  })

  it('opens a video exactly as large as its limit', async () => {
    const { fixture } = await opened({ '/a.mp4': MP4 }, '/a.mp4', {
      limits: { openVideoMaxBytes: MP4.byteLength },
    })
    expect(fixture.puts.map(put => put.mediaType)).toEqual(['video/mp4'])
  })

  it('answers as any read does when the video is not there, and stores nothing', async () => {
    const { fixture, result } = await opened({}, '/gone.mp4')
    expect(fixture.puts).toEqual([])
    expect(textOf(result)).toBe(
      'open did not run: there is nothing at "/gone.mp4". Sending it again will not help. Instead: list its folder with Files list, or look for the name with Files find.',
    )
  })

  it('reads a video up to its own limit, past the limit of the files it reads as pictures', async () => {
    const { fixture } = await opened({ '/a.webm': MP4 }, '/a.webm', {
      limits: { openMaxBytes: 10 },
    })
    expect(fixture.puts.map(put => put.mediaType)).toEqual(['video/webm'])
  })

  it('refuses a video over its limit, naming the limit, and stores nothing', async () => {
    const limit = MP4.byteLength - 1
    const { fixture, result } = await opened({ '/a.mp4': MP4 }, '/a.mp4', {
      limits: { openVideoMaxBytes: limit },
    })
    expect(fixture.puts).toEqual([])
    expect(textOf(result)).toBe(
      `open did not run: "/a.mp4" is larger than ${limit} bytes, the most that is opened. Sending it again will not help. Instead: open a smaller copy; with Shell among your tools, make one there.`,
    )
  })

  it('says so when the store refuses what it was given, and gives the model nothing to read', async () => {
    const fixture = filesFixture({ '/a.mov': MP4 })
    fixture.stored.answer = () =>
      fail({ kind: 'too-large', reason: 'over the budget of the store' })
    const author = value(createFilesAuthor(filesConstruction()))
    const result = await runBlocks(author, 'open', { path: '/a.mov' }, fixture.environment)
    expect(textOf(result)).toBe(
      'open did not run: "/a.mov" was not stored: over the budget of the store. Sending it again will not help.',
    )
  })
})

describe('the construction of Files names the limits of open', () => {
  it.each([
    'openMaxBytes',
    'openVideoMaxBytes',
    'imageMaxWidth',
    'imageMaxHeight',
    'imageMaxDecodedBytes',
    'imageConcurrency',
  ])('refuses a construction without %s, or with zero for it', name => {
    const complete = filesConstruction()
    if (complete.kind !== 'object') throw new Error('object')
    const without = { ...complete, entries: complete.entries.filter(entry => entry.key !== name) }
    expect(createFilesAuthor(without)).toMatchObject({
      failure: { field: 'construction', reason: `${name}: it is missing; it takes a whole number` },
    })
    expect(createFilesAuthor(filesConstruction({ [name]: 0 }))).toHaveProperty('failure')
  })
})
