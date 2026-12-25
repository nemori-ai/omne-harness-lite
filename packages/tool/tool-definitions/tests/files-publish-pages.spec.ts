import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolResult } from '@omne-harness/tool-contract'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import { createFilesAuthor, type FilesAuthorEnvironment } from '@omne-harness/tool-definitions'
import { filesConstruction, filesFixture, productOf } from './fixtures/files.ts'
import { runRaw, value } from './run-author.ts'

const MIB = 1024 * 1024
/** The page a publish reads, as the tool specification gives it. */
const PAGE = 4 * MIB

function random(seed: number) {
  let state = seed >>> 0
  return (n: number) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    return Math.floor((state / 2 ** 32) * n)
  }
}
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
function filled(size: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(size)
  const next = random(seed)
  for (let at = 0; at < size; at += 997) bytes[at] = next(256)
  return bytes
}
/** A WAV header and silence: `open` keeps it as a recording, whatever its length. */
function wav(size: number): Uint8Array {
  const bytes = new Uint8Array(size)
  bytes.set([82, 73, 70, 70, 1, 2, 3, 4])
  return bytes
}

/**
 * A sink that takes the pages as media does and keeps only their digest; it counts the bytes the
 * file facility handed out that it has not yet taken, and the most of them at any read.
 */
function pagedWorld(initial: Record<string, Uint8Array>, shortReads: (asked: number) => number) {
  const fixture = filesFixture(initial)
  let handedOut = 0
  let taken = 0
  let mostHeld = 0
  const stored: { digest: string; bytes: number; declared?: number }[] = []
  const reads: number[] = []
  const files: FilesAuthorEnvironment['files'] = {
    ...fixture.environment.files,
    read: async request => {
      mostHeld = Math.max(mostHeld, handedOut - taken)
      const asked = request.limitBytes ?? Infinity
      reads.push(asked)
      const answer = await fixture.environment.files.read({
        ...request,
        limitBytes: Math.max(1, Math.min(asked, shortReads(asked))),
      })
      if (answer.kind === 'done') handedOut += answer.value.bytes.byteLength
      return answer
    },
  }
  const environment: FilesAuthorEnvironment = {
    ...fixture.environment,
    files,
    media: {
      ...fixture.environment.media,
      put: async ({ bytes, declaredBytes, mediaType }) => {
        if (bytes instanceof Uint8Array) throw new Error('a publish hands over pages')
        const hash = createHash('sha256')
        let size = 0
        try {
          for await (const page of bytes) {
            hash.update(page)
            size += page.byteLength
            taken += page.byteLength
          }
        } catch (error) {
          return fail({ kind: 'unavailable', operation: 'media.put', reason: String(error) })
        }
        const kept = { digest: hash.digest('hex'), bytes: size }
        stored.push(declaredBytes === undefined ? kept : { ...kept, declared: declaredBytes })
        return succeed({
          ...productOf({ mediaType, bytes: new Uint8Array(0) }),
          ref: { ...productOf({ mediaType, bytes: new Uint8Array(0) }).ref, bytes: String(size) },
        })
      },
    },
  }
  return { fixture, environment, stored, reads, mostHeld: () => mostHeld }
}

const publishOf = (limit = 64 * MIB) =>
  value(createFilesAuthor(filesConstruction({ publishMaxBytes: limit })))

describe('Files publish reads page by page (C3)', () => {
  it('stores every byte in order, the digest equal, holding at most two pages, wherever reads come up short', async () => {
    const next = random(2383)
    for (let n = 0; n < 8; n += 1) {
      const size = n === 0 ? 0 : n === 1 ? PAGE : n === 2 ? 64 * MIB : next(64 * MIB)
      const bytes = filled(size, n)
      const short = n % 2 === 0 ? (asked: number) => asked : () => 1 + next(PAGE)
      const w = pagedWorld({ '/out/film.bin': bytes }, short)
      await runRaw(publishOf(), 'publish', { path: '/out/film.bin' }, w.environment)
      expect(w.stored, `case ${n}`).toEqual([
        { digest: digest(bytes), bytes: size, declared: size },
      ])
      expect(Math.max(0, ...w.reads), `case ${n}`).toBeLessThanOrEqual(PAGE)
      expect(w.mostHeld(), `case ${n}`).toBeLessThanOrEqual(2 * PAGE)
    }
  }, 120_000)

  it('refuses before it reads a byte a file larger than publishMaxBytes', async () => {
    const w = pagedWorld({ '/out/film.bin': filled(3 * MIB, 1) }, asked => asked)
    await expect(
      runRaw(publishOf(2 * MIB), 'publish', { path: '/out/film.bin' }, w.environment),
    ).rejects.toThrow(
      'publish did not run: "/out/film.bin" is 3145728 bytes, and at most 2097152 can be handed over. Sending it again will not help. Instead: publish something smaller; with Shell among your tools, compress or split it first.',
    )
    expect([w.reads, w.stored]).toEqual([[], []])
  })

  it('a writer between two reads: the file changed while it was published, and media keeps nothing', async () => {
    for (const between of [1, 2]) {
      const w = pagedWorld({ '/out/film.bin': filled(10 * MIB, 3) }, asked => asked)
      const read = w.environment.files.read
      let count = 0
      const changing: FilesAuthorEnvironment = {
        ...w.environment,
        files: {
          ...w.environment.files,
          read: async request => {
            count += 1
            if (count === between + 1) w.fixture.set('/out/film.bin', 'rewritten')
            return read(request)
          },
          stat: async request => {
            const answer = await w.environment.files.stat(request)
            return count >= 3 && answer.kind === 'done'
              ? { ...answer, value: { ...answer.value, version: 'rewritten' } }
              : answer
          },
        },
      }
      await expect(
        runRaw(publishOf(), 'publish', { path: '/out/film.bin' }, changing),
      ).rejects.toThrow(
        'publish did not run: "/out/film.bin" changed while it was read. Nothing was done; send the same call again.',
      )
      expect(w.stored, `after read ${between}`).toEqual([])
    }
  })
})

describe('the limit of publish is not the limit of open (C2)', () => {
  const FILE = 40 * MIB
  const both = (limits: Record<string, number>) => {
    const fixture = filesFixture({ '/w/take.wav': wav(FILE) })
    const author = value(createFilesAuthor(filesConstruction(limits)))
    return {
      fixture,
      publish: () => runRaw(author, 'publish', { path: '/w/take.wav' }, fixture.environment),
      open: () => runRaw(author, 'open', { path: '/w/take.wav' }, fixture.environment),
    }
  }

  it('publishes 40 MiB under a product limit of 64 MiB while open still refuses it at 1 MiB', async () => {
    const { fixture, publish, open } = both({ openMaxBytes: MIB, publishMaxBytes: 64 * MIB })
    const published = (await publish()) as ToolResult<ToolMessageContentBlock>
    expect(published.content[0]).toMatchObject({
      text: expect.stringMatching(/^done Files publish/),
    })
    expect(fixture.puts[0]?.bytes.byteLength).toBe(FILE)
    await expect(open()).rejects.toThrow(
      `open did not run: "/w/take.wav" is larger than ${MIB} bytes, the most that is opened. Sending it again will not help. Instead: open a smaller copy; with Shell among your tools, make one there.`,
    )
  })

  it('and the other way round: open takes what publish refuses', async () => {
    const { publish, open } = both({ openMaxBytes: 64 * MIB, publishMaxBytes: MIB })
    await expect(publish()).rejects.toThrow(
      'publish did not run: "/w/take.wav" is 41943040 bytes, and at most 1048576 can be handed over. Sending it again will not help. Instead: publish something smaller; with Shell among your tools, compress or split it first.',
    )
    expect(JSON.stringify(await open())).toContain('done Files open')
  })
})

describe('Files publish declares the types of sound and pictures (C7)', () => {
  it.each([
    ['mp4', 'video/mp4'],
    ['mov', 'video/quicktime'],
    ['webm', 'video/webm'],
    ['mp3', 'audio/mpeg'],
    ['gif', 'image/gif'],
    ['m4v', 'application/octet-stream'],
    ['m4a', 'application/octet-stream'],
    ['aac', 'application/octet-stream'],
    ['flac', 'application/octet-stream'],
    ['ogg', 'application/octet-stream'],
    ['opus', 'application/octet-stream'],
    ['svg', 'application/octet-stream'],
    ['srt', 'application/octet-stream'],
    ['vtt', 'application/octet-stream'],
    ['zip', 'application/octet-stream'],
  ])('.%s as %s', async (extension, mediaType) => {
    const fixture = filesFixture({ [`/w/a.${extension}`]: new Uint8Array([1, 2, 3]) })
    await runRaw(publishOf(), 'publish', { path: `/w/a.${extension}` }, fixture.environment)
    expect(fixture.puts[0]?.mediaType).toBe(mediaType)
  })

  it.each([
    ['json', 'application/json'],
    ['.csv', 'text/csv'],
    ['Makefile', 'application/octet-stream'],
    ['main.py', 'application/octet-stream'],
    ['a.constructor', 'application/octet-stream'],
  ])('a file named %s as %s', async (name, mediaType) => {
    const fixture = filesFixture({ [`/w/${name}`]: new Uint8Array([1, 2, 3]) })
    await runRaw(publishOf(), 'publish', { path: `/w/${name}` }, fixture.environment)
    expect(fixture.puts[0]?.mediaType).toBe(mediaType)
  })

  it('a refusal of media for bytes that are not the declared type fails the call with it', async () => {
    const fixture = filesFixture({ '/w/a.mp4': new Uint8Array([1, 2, 3]) })
    fixture.stored.answer = () =>
      fail({ kind: 'invalid', reason: 'the bytes are not of the named type' })
    await expect(
      runRaw(publishOf(), 'publish', { path: '/w/a.mp4' }, fixture.environment),
    ).rejects.toThrow(
      'publish did not run: "/w/a.mp4" was not stored: the bytes are not of the named type. Sending it again will not help.',
    )
  })
})

describe('Files publish stops on what happens to the file between and after the pages', () => {
  const MIB_10 = 10 * MIB
  const changedAfter = (answer: 'version' | 'size') => {
    const w = pagedWorld({ '/out/film.bin': filled(MIB_10, 5) }, asked => asked)
    let stats = 0
    const environment: FilesAuthorEnvironment = {
      ...w.environment,
      files: {
        ...w.environment.files,
        stat: async request => {
          stats += 1
          const said = await w.environment.files.stat(request)
          if (stats < 2 || said.kind !== 'done') return said
          return answer === 'version'
            ? { ...said, value: { ...said.value, version: 'later' } }
            : { ...said, value: { ...said.value, sizeBytes: said.value.sizeBytes + 1 } }
        },
      },
    }
    return { w, environment }
  }

  it.each(['version', 'size'] as const)(
    'a %s that changed after the last page: the file changed while it was published',
    async answer => {
      const { w, environment } = changedAfter(answer)
      await expect(
        runRaw(publishOf(), 'publish', { path: '/out/film.bin' }, environment),
      ).rejects.toThrow(
        'publish did not run: "/out/film.bin" changed while it was read. Nothing was done; send the same call again.',
      )
      expect(w.stored).toEqual([])
    },
  )

  it('a page the facility cannot read: the call fails with the reply of the facility, and nothing is kept', async () => {
    const w = pagedWorld({ '/out/film.bin': filled(MIB_10, 6) }, asked => asked)
    let reads = 0
    const environment: FilesAuthorEnvironment = {
      ...w.environment,
      files: {
        ...w.environment.files,
        read: async request => {
          reads += 1
          return reads === 2
            ? { kind: 'rejected', requestId: 'page-2', reason: 'unavailable' }
            : w.environment.files.read(request)
        },
      },
    }
    await expect(
      runRaw(publishOf(), 'publish', { path: '/out/film.bin' }, environment),
    ).rejects.toThrow(
      'publish broke inside: the files of this machine could not be reached. This is a fault of the tool, not of your call. Nothing was done.',
    )
    expect(w.stored).toEqual([])
  })

  it('a page longer than the file was when it began: the file changed while it was published', async () => {
    const w = pagedWorld({ '/out/film.bin': filled(MIB_10, 7) }, asked => asked)
    const environment: FilesAuthorEnvironment = {
      ...w.environment,
      files: {
        ...w.environment.files,
        read: async request => {
          const said = await w.environment.files.read(request)
          return said.kind === 'done' && (request.offsetBytes ?? 0) > 0
            ? { ...said, value: { ...said.value, bytes: new Uint8Array(4 * MIB + 1) } }
            : said
        },
      },
    }
    await expect(
      runRaw(publishOf(), 'publish', { path: '/out/film.bin' }, environment),
    ).rejects.toThrow(
      'publish did not run: "/out/film.bin" changed while it was read. Nothing was done; send the same call again.',
    )
    expect(w.stored).toEqual([])
  })
})
