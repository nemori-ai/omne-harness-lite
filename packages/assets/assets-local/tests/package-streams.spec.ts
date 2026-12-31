import { localDurableFiles } from '@omne-harness/sqlite-provider'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  PACKAGE_PART_BYTES,
  PackageReadFailure,
  capabilityId,
  digestBytes,
  type ByteRange,
  type CapabilityId,
  type JsonValue,
  type PackageReader,
} from '@omne-harness/assets'
import type { DurableFiles } from '@omne-harness/sql-contract'
import { lookupOf } from './lookup.ts'
import { fileDigest } from '../src/file-parts.ts'
import {
  createPublishedPackages,
  versionDirectoryName,
  type PackageRecords,
} from '../src/packages.ts'

const LIMIT = 128 * 1024 * 1024

function id(category: string, name: string): CapabilityId {
  const made = capabilityId(category, name)
  if (!made.ok) throw new Error('invalid identity')
  return made.id
}
const reel = id('reel', 'cut')

const categories = lookupOf({
  category: 'reel',
  schema: { kind: 'null' },
  judge: () => ({ ok: true }),
  deriveDeclarations: () => ({ entries: [] }),
  references: () => [],
  layout: {
    namespace: 'reels',
    limits: { files: 4, fileBytes: LIMIT, totalBytes: LIMIT },
    async inspect() {
      return { ok: { kind: 'object', entries: [] } }
    },
  },
})

/** Records that keep what each publish committed, so a reader finds the version afterwards. */
function keptRecords(over: Partial<PackageRecords> = {}) {
  const bodies = new Map<string, JsonValue>()
  let commits = 0
  const records: PackageRecords = {
    async publishAndHold(input) {
      commits += 1
      bodies.set(input.pinned.version, input.pinned.body as JsonValue)
      return { kind: 'committed', operationId: input.operationId, revision: 1, changed: true }
    },
    async readAssetRevision() {
      return { ok: 0 }
    },
    async readVersionRecord(_assetRef, version) {
      const body = bodies.get(version)
      return { ok: body === undefined ? undefined : { category: 'reel', name: 'cut', body } }
    },
    ...over,
  }
  return { records, commits: () => commits }
}

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function setup(over: Partial<PackageRecords> = {}, durable: DurableFiles = localDurableFiles) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'assets-package-streams-')))
  roots.push(root)
  const kept = keptRecords(over)
  const packages = createPublishedPackages({
    packageDurability: durable,
    root,
    holdingScope: 'tenant-a',
    categories,
    records: kept.records,
  })
  return { root, packages, commits: kept.commits }
}

type Source = Readonly<Record<string, Uint8Array>>

/** A source that only streams: its whole read throws, so a publish that reads a file whole fails. */
function streaming(
  files: Source,
  part: (path: string, index: number, bytes: Uint8Array) => Uint8Array | Promise<Uint8Array> = (
    _,
    __,
    bytes,
  ) => bytes,
): PackageReader {
  return {
    async manifest() {
      const entries = Object.entries(files).map(([path, bytes]) => ({
        path,
        bytes: bytes.byteLength,
        digest: digestBytes(bytes),
      }))
      return { ok: { entries } }
    },
    async open() {
      throw new Error('read whole')
    },
    async *stream(path) {
      const bytes = files[path]
      if (bytes === undefined) throw new PackageReadFailure('entry-not-found')
      for (let at = 0, index = 0; at < bytes.byteLength; at += PACKAGE_PART_BYTES, index += 1)
        yield await part(path, index, bytes.subarray(at, at + PACKAGE_PART_BYTES))
    },
  }
}

const publish = (packages: ReturnType<typeof setup>['packages'], from: PackageReader) =>
  packages.publish({
    capability: reel,
    from,
    operationId: 'publish-reel',
    holding: { holdingRef: 'held-reel', sources: [], grants: [] },
  })

async function collected(parts: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const taken: Uint8Array[] = []
  for await (const part of parts) {
    expect(part.byteLength).toBeLessThanOrEqual(PACKAGE_PART_BYTES)
    taken.push(part.slice())
  }
  return new Uint8Array(Buffer.concat(taken))
}

async function failureOf(parts: AsyncIterable<Uint8Array>): Promise<string | undefined> {
  try {
    for await (const _ of parts);
    return undefined
  } catch (error) {
    return error instanceof PackageReadFailure ? error.failure : String(error)
  }
}

/** A small, seeded generator, so a failing case can be found again. */
function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    return state / 2 ** 32
  }
}

function bytesOf(size: number, random: () => number): Uint8Array {
  const bytes = new Uint8Array(size)
  const word = Math.floor(random() * 255) + 1
  for (let at = 0; at < size; at += 1) bytes[at] = (at * word + (at >>> 8)) & 0xff
  return bytes
}

const stagingOf = (root: string) =>
  existsSync(join(root, '.staging')) ? readdirSync(join(root, '.staging')) : []

describe('a published package streams what was published (I-5)', () => {
  it('for random sizes up to 64 MiB and random ranges, the parts joined are the bytes, each part at most 4 MiB', async () => {
    const random = seeded(2388)
    const sizes = [0, 1, PACKAGE_PART_BYTES, PACKAGE_PART_BYTES + 1, 64 * 1024 * 1024]
    for (let index = 0; index < 7; index += 1) sizes.push(Math.floor(random() * 24 * 1024 * 1024))
    for (const size of sizes) {
      const bytes = bytesOf(size, random)
      const { packages } = setup()
      const published = await publish(packages, streaming({ 'cut.bin': bytes }))
      expect(published.kind).toBe('published')
      if (published.kind !== 'published') continue
      const reader = packages.reader({ assetRef: 'reel/cut', version: published.version })
      const digest = digestBytes(bytes)
      expect(Buffer.compare(await collected(reader.stream!('cut.bin', digest)), bytes)).toBe(0)
      for (let draw = 0; draw < 6; draw += 1) {
        const offset = Math.floor(random() * (size + 2))
        const length = Math.floor(random() * (size + 2))
        const range: ByteRange = { offset, length }
        const got = await collected(reader.stream!('cut.bin', digest, range))
        const want = bytes.subarray(Math.min(offset, size), Math.min(size, offset + length))
        expect(Buffer.compare(got, want), `size ${size}, ${offset}+${length}`).toBe(0)
      }
    }
  }, 120_000)

  it('bytes changed on disk end a whole read with material-unavailable after the parts, never in success', async () => {
    const bytes = bytesOf(PACKAGE_PART_BYTES * 2 + 5, seeded(7))
    const { root, packages } = setup()
    const published = await publish(packages, streaming({ 'cut.bin': bytes }))
    if (published.kind !== 'published') throw new Error(published.kind)
    const file = join(root, 'reels', 'cut', versionDirectoryName(published.version), 'cut.bin')
    const changed = bytes.slice()
    changed[changed.byteLength - 1] = (changed.at(-1) ?? 0) ^ 0xff
    writeFileSync(file, changed)
    const reader = packages.reader({ assetRef: 'reel/cut', version: published.version })
    let seen = 0
    const ending = await failureOf(
      (async function* () {
        for await (const part of reader.stream!('cut.bin', digestBytes(bytes))) {
          seen += part.byteLength
          yield part
        }
      })(),
    )
    expect(ending).toBe('material-unavailable')
    expect(seen).toBe(bytes.byteLength)
    // A range checks only the size: the same bytes come back, and a file of another size ends at once.
    const range = { offset: 0, length: 3 }
    expect([...(await collected(reader.stream!('cut.bin', digestBytes(bytes), range)))]).toEqual([
      ...changed.subarray(0, 3),
    ])
    writeFileSync(file, changed.subarray(1))
    expect(await failureOf(reader.stream!('cut.bin', digestBytes(bytes), range))).toBe(
      'material-unavailable',
    )
  })

  it('a file cut short while it is read ends with material-unavailable', async () => {
    const bytes = bytesOf(PACKAGE_PART_BYTES * 2 + 5, seeded(5))
    const { root, packages } = setup()
    const published = await publish(packages, streaming({ 'cut.bin': bytes }))
    if (published.kind !== 'published') throw new Error(published.kind)
    const file = join(root, 'reels', 'cut', versionDirectoryName(published.version), 'cut.bin')
    const reader = packages.reader({ assetRef: 'reel/cut', version: published.version })
    const ending = await failureOf(
      (async function* () {
        for await (const part of reader.stream!('cut.bin', digestBytes(bytes))) {
          truncateSync(file, 1)
          yield part
        }
      })(),
    )
    expect(ending).toBe('material-unavailable')
  })

  it('closes the file whether the caller reads it to the end or stops after one part', async () => {
    const bytes = bytesOf(PACKAGE_PART_BYTES * 2 + 5, seeded(9))
    const { root, packages } = setup()
    const published = await publish(packages, streaming({ 'cut.bin': bytes }))
    if (published.kind !== 'published') throw new Error(published.kind)
    const reader = packages.reader({ assetRef: 'reel/cut', version: published.version })
    const open = () => readdirSync('/dev/fd').length
    const before = open()
    for await (const _ of reader.stream!('cut.bin', digestBytes(bytes))) break
    expect(open()).toBe(before)
    await collected(reader.stream!('cut.bin', digestBytes(bytes)))
    expect(open()).toBe(before)
    const file = join(root, 'reels', 'cut', versionDirectoryName(published.version), 'cut.bin')
    expect(await fileDigest(file)).toBe(digestBytes(bytes))
    expect(open()).toBe(before)
  })

  it('a path or digest outside the manifest ends with entry-not-found, a version without a record with package-not-found', async () => {
    const bytes = bytesOf(10, seeded(3))
    const { packages } = setup()
    const published = await publish(packages, streaming({ 'cut.bin': bytes }))
    if (published.kind !== 'published') throw new Error(published.kind)
    const reader = packages.reader({ assetRef: 'reel/cut', version: published.version })
    expect(await failureOf(reader.stream!('other.bin', digestBytes(bytes)))).toBe('entry-not-found')
    expect(await failureOf(reader.stream!('cut.bin', 'sha256:00'))).toBe('entry-not-found')
    const none = packages.reader({ assetRef: 'reel/cut', version: 'sha256:01' })
    expect(await failureOf(none.stream!('cut.bin', digestBytes(bytes)))).toBe('package-not-found')
  })
})

describe('the staging of a publish is written part by part (C4)', () => {
  const bytes = bytesOf(PACKAGE_PART_BYTES * 3 + 17, seeded(11))

  it('a source that fails at its k-th part leaves no staging and records no version', async () => {
    for (const k of [0, 1, 3]) {
      const { root, packages, commits } = setup()
      const from = streaming({ 'cut.bin': bytes }, (_, index, part) => {
        if (index === k) throw new PackageReadFailure('unavailable')
        return part
      })
      expect(await publish(packages, from)).toEqual({
        kind: 'rejected',
        rejection: { kind: 'source-failed', failure: 'unavailable' },
      })
      expect(stagingOf(root)).toEqual([])
      expect(commits()).toBe(0)
    }
  })

  it('a source that throws anything else at a part leaves no staging, records no version and answers unknown', async () => {
    const { root, packages, commits } = setup()
    const from = streaming({ 'cut.bin': bytes }, (_, index, part) => {
      if (index === 2) throw new Error('source broke')
      return part
    })
    expect(await publish(packages, from)).toEqual({ kind: 'unknown', operationId: 'publish-reel' })
    expect(stagingOf(root)).toEqual([])
    expect(commits()).toBe(0)
  })

  it.each([
    ['bytes of the same size that differ', (part: Uint8Array) => part.map(byte => byte ^ 1)],
    ['more bytes than listed', (part: Uint8Array) => new Uint8Array([...part, 0])],
    ['fewer bytes than listed', (part: Uint8Array) => part.subarray(1)],
  ])('%s leave no staging and are material-unavailable', async (_, change) => {
    const { root, packages, commits } = setup()
    const from = streaming({ 'cut.bin': bytes }, (_, index, part) =>
      index === 3 ? change(part) : part,
    )
    expect(await publish(packages, from)).toEqual({
      kind: 'rejected',
      rejection: { kind: 'source-failed', failure: 'material-unavailable' },
    })
    expect(stagingOf(root)).toEqual([])
    expect(commits()).toBe(0)
  })

  it('a source that never stops is cut off once it passes the listed size', async () => {
    const { root, packages, commits } = setup()
    const endless: PackageReader = {
      ...streaming({ 'cut.bin': bytes }),
      async *stream() {
        for (;;) yield new Uint8Array(PACKAGE_PART_BYTES)
      },
    }
    expect(await publish(packages, endless)).toEqual({
      kind: 'rejected',
      rejection: { kind: 'source-failed', failure: 'material-unavailable' },
    })
    expect(stagingOf(root)).toEqual([])
    expect(commits()).toBe(0)
  })

  it('a disk that cannot take the next part leaves no staging, records no version and answers unknown', async () => {
    let written = 0
    const full: DurableFiles = {
      write: (path, produce) =>
        localDurableFiles.write(path, draft =>
          produce(
            new Proxy(draft, {
              get(target, key) {
                if (key !== 'write') return Reflect.get(target, key, target)
                return async (...args: Parameters<typeof target.write>) => {
                  written += 1
                  if (written === 2)
                    throw Object.assign(new Error('no space left'), { code: 'ENOSPC' })
                  return target.write(...args)
                }
              },
            }),
          ),
        ),
      directory: path => localDurableFiles.directory(path),
    }
    const { root, packages, commits } = setup({}, full)
    expect(await publish(packages, streaming({ 'cut.bin': bytes }))).toEqual({
      kind: 'unknown',
      operationId: 'publish-reel',
    })
    expect(stagingOf(root)).toEqual([])
    expect(commits()).toBe(0)
  })

  it('a process that falls between two parts leaves its staging to the recovery scan, which clears it; no version is recorded', async () => {
    const { root, packages, commits } = setup()
    const reached = Promise.withResolvers<void>()
    const from = streaming({ 'cut.bin': bytes }, async (_, index, part) => {
      if (index === 2) {
        reached.resolve()
        await new Promise(() => {})
      }
      return part
    })
    void publish(packages, from)
    await reached.promise
    expect(stagingOf(root)).toHaveLength(1)
    const restarted = createPublishedPackages({
      packageDurability: localDurableFiles,
      root,
      holdingScope: 'tenant-a',
      categories,
      records: keptRecords().records,
    })
    expect(await restarted.recover('own')).toMatchObject({ discarded: 1 })
    expect(stagingOf(root)).toEqual([])
    expect(commits()).toBe(0)
  })
})
