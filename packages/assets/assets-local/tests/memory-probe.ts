// Run by package-memory.spec.ts in a child `node --expose-gc`: publishes one file of the given size from a reader that
// streams it off disk, then streams it back from the published package, and prints what memory each phase held.
import { open, rm, truncate } from 'node:fs/promises'
import { join } from 'node:path'
import { localDurableFiles } from '@omne-harness/sqlite-provider'
import {
  capabilityId,
  createDigester,
  type JsonValue,
  type PackageReader,
} from '@omne-harness/assets'
import { fileDigest, fileParts } from '../src/file-parts.ts'
import { createPublishedPackages } from '../src/packages.ts'

const [root, sizeText, collect] = process.argv.slice(2)
if (root === undefined || sizeText === undefined) throw new Error('usage: <root> <bytes> [gc]')
const size = Number(sizeText)
const gc = collect === 'gc' ? (globalThis as { gc?: () => void }).gc : undefined
if (collect === 'gc' && gc === undefined) throw new Error('run with --expose-gc')

const held = () => {
  const { heapUsed, arrayBuffers } = process.memoryUsage()
  return heapUsed + arrayBuffers
}

/** The most memory held above where the phase began; with gc, only what is still reachable is counted. */
function meter() {
  gc?.()
  const base = held()
  let most = 0
  return {
    sample() {
      gc?.()
      most = Math.max(most, held() - base)
    },
    mib: () => Math.round((most / 2 ** 20) * 10) / 10,
  }
}

const source = join(root, 'source.bin')
await (await open(source, 'w')).close()
await truncate(source, size)
const digest = await fileDigest(source)
const id = capabilityId('reel', 'cut')
if (!id.ok) throw new Error('identity')

const publishing = meter()
const from: PackageReader = {
  async manifest() {
    return { ok: { entries: [{ path: 'cut.bin', bytes: size, digest }] } }
  },
  async open() {
    throw new Error('read whole')
  },
  async *stream(path, expected, range) {
    for await (const part of fileParts(source, { bytes: size, digest: expected }, range)) {
      publishing.sample()
      yield part
    }
  },
}
const bodies = new Map<string, JsonValue>()
const packages = createPublishedPackages({
  packageDurability: localDurableFiles,
  root: join(root, 'packages'),
  holdingScope: 'tenant-a',
  categories: {
    lookup: category =>
      category !== 'reel'
        ? undefined
        : {
            category: 'reel',
            schema: { kind: 'null' },
            judge: () => ({ ok: true }),
            deriveDeclarations: () => ({ entries: [] }),
            references: () => [],
            layout: {
              namespace: 'reels',
              limits: { files: 1, fileBytes: size, totalBytes: size },
              inspect: async () => ({ ok: { kind: 'object', entries: [] } }),
            },
          },
  },
  records: {
    async publishAndHold(input) {
      bodies.set(input.pinned.version, input.pinned.body as JsonValue)
      return { kind: 'committed', operationId: input.operationId, revision: 1, changed: true }
    },
    readAssetRevision: async () => ({ ok: 0 }),
    async readVersionRecord(_, version) {
      const body = bodies.get(version)
      return { ok: body === undefined ? undefined : { category: 'reel', name: 'cut', body } }
    },
  },
})
const started = performance.now()
const published = await packages.publish({
  capability: id.id,
  from,
  operationId: 'probe',
  holding: { holdingRef: 'held', sources: [], grants: [] },
})
if (published.kind !== 'published') throw new Error(JSON.stringify(published))
const publishSeconds = (performance.now() - started) / 1000
await rm(source)

const reading = meter()
const reader = packages.reader({ assetRef: 'reel/cut', version: published.version })
const digester = createDigester()
let bytes = 0
const readStarted = performance.now()
for await (const part of reader.stream!('cut.bin', digest)) {
  digester.update(part)
  bytes += part.byteLength
  reading.sample()
}
const readSeconds = (performance.now() - readStarted) / 1000
await rm(join(root, 'packages'), { recursive: true, force: true })

console.log(
  JSON.stringify({
    bytes,
    same: digester.digest() === digest,
    publishMiB: publishing.mib(),
    readMiB: reading.mib(),
    publishSeconds: Math.round(publishSeconds * 10) / 10,
    readSeconds: Math.round(readSeconds * 10) / 10,
  }),
)
