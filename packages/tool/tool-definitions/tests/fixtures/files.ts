import { createHash } from 'node:crypto'
import type {
  FileDigest,
  FileIdentity,
  FileInformation,
  FacilityResult,
} from '@omne-harness/execution-environment-contract'
import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  judgeContentBlock,
  type ContentBlock,
  type ContentReference,
} from '@omne-harness/content-block'
import type {
  ToolMediaFragment,
  ToolMediaOriginal,
  ToolMediaProduct,
  ToolMediaReader,
  ToolMediaReadRefusal,
  ToolMediaSink,
  ToolPrimitiveFailure,
} from '@omne-harness/tool-contract/provider'
import type { FilesAuthorEnvironment } from '@omne-harness/tool-definitions'

/** A put as the store took it: the pages joined, so a test reads what was stored. */
type Put = Readonly<{ mediaType: string; bytes: Uint8Array; declaredBytes?: number }>
/** The bytes a sink is given, taken page by page as media takes them; a source that throws stores nothing. */
export async function taken(bytes: Parameters<ToolMediaSink['put']>[0]['bytes']) {
  if (bytes instanceof Uint8Array) return bytes
  const pages: Uint8Array[] = []
  for await (const page of bytes) pages.push(page.slice())
  return new Uint8Array(Buffer.concat(pages))
}
/** A product as the store would answer it: the reference names the bytes it was given. */
export const productOf = (put: Put): ToolMediaProduct => ({
  ref: {
    storage: 'media',
    key: `stored-${put.bytes.byteLength}`,
    mediaType: put.mediaType,
    bytes: String(put.bytes.byteLength),
    digest: `sha256:${'d'.repeat(64)}`,
  },
  facts: put.mediaType.startsWith('audio/')
    ? { kind: 'voice', durationMs: 1000, sampleRate: 16_000, channels: 1 }
    : put.mediaType.startsWith('video/') || put.mediaType === 'application/pdf'
      ? { kind: 'file' }
      : { kind: 'image', widthPixels: 0, heightPixels: 0 },
})

type ReaderAnswer = Outcome<readonly ContentBlock[], ToolMediaReadRefusal>
function said(id: string, text: string): ContentBlock {
  const judged = judgeContentBlock({
    kind: 'text',
    id,
    visibility: { toHuman: true, toModel: true },
    text,
  })
  if ('rejected' in judged) throw new Error(judged.rejected)
  return judged.ok
}

/** A reader that answers a fixed description and a fixed interval, and keeps what it was asked. */
export function readerDouble() {
  const asked: (Readonly<{ ref: ContentReference }> & { fragment?: ToolMediaFragment })[] = []
  const answers: { describe: ReaderAnswer; read: ReaderAnswer } = {
    describe: succeed([said('Files.open.header', '{"length":12}')]),
    read: succeed([said('Files.open.header', '{"frames":[]}')]),
  }
  const reader: ToolMediaReader = {
    describe: async input => {
      asked.push(input)
      return answers.describe
    },
    read: async input => {
      asked.push(input)
      return answers.read
    },
  }
  return { reader, asked, answers }
}

export const digestOf = (bytes: string | Uint8Array): FileDigest =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`

export function filesFixture(initial: Record<string, string | Uint8Array> = {}) {
  const encoder = new TextEncoder()
  const files = new Map(
    Object.entries(initial).map(([path, content]) => [
      path,
      { bytes: typeof content === 'string' ? encoder.encode(content) : content, version: '1' },
    ]),
  )
  const puts: Put[] = []
  const stored = {
    answer: (put: Put): Outcome<ToolMediaProduct, ToolPrimitiveFailure> => succeed(productOf(put)),
  }
  const originals = new Map<string, Outcome<ToolMediaOriginal, ToolPrimitiveFailure>>()
  const held = new Map<string, Outcome<ToolMediaProduct, ToolPrimitiveFailure>>()
  const writes: { path: string; expectedVersion?: string; digest?: string }[] = []
  let checksContent = true
  const mkdirs: { path: string; parents: boolean }[] = []
  const batches: unknown[] = []
  const keptOfBatch: { path: string; kept: { id: string } }[] = []
  const leftoverOfBatch: typeof keptOfBatch = []
  const searches: Parameters<FilesAuthorEnvironment['files']['search']>[0][] = []
  let batchUnknown = false
  const done = <T>(value: T): FacilityResult<T> => ({ kind: 'done', requestId: 'fixture', value })
  const rejected = (
    reason: 'notFound' | 'conflict' | 'unsupported' | 'unavailable' = 'unsupported',
  ) => ({ kind: 'rejected', requestId: 'fixture', reason }) as const
  const identity = (path: string, version = '1'): FileIdentity => ({
    object: { token: `opaque:${path}` },
    handle: { object: { token: `opaque:${path}` }, generation: 'g' },
    version,
  })
  const information = (path: string): FileInformation => ({
    ...identity(path, files.get(path)?.version),
    type: 'file',
    sizeBytes: files.get(path)?.bytes.byteLength ?? 0,
    modifiedMs: 123,
  })
  const environment: FilesAuthorEnvironment = {
    media: {
      put: async ({ mediaType, bytes, declaredBytes }) => {
        let whole: Uint8Array
        try {
          whole = await taken(bytes)
        } catch (error) {
          return fail({ kind: 'unavailable', operation: 'media.put', reason: String(error) })
        }
        const put = {
          mediaType,
          bytes: whole,
          ...(declaredBytes === undefined ? {} : { declaredBytes }),
        }
        puts.push(put)
        return stored.answer(put)
      },
      hold: async ({ ref }) =>
        held.get(ref.key) ??
        fail({ kind: 'invalid' as const, reason: 'the reference is not a medium of this tenant' }),
      read: async ({ ref }) =>
        originals.get(ref.digest) ??
        fail({ kind: 'invalid' as const, reason: 'the reference is not a medium of this tenant' }),
    },
    files: {
      read: async ({ path, offsetBytes = 0, limitBytes }) => {
        const file = files.get(path)
        if (!file) return rejected('notFound')
        const bytes = file.bytes.slice(
          offsetBytes,
          limitBytes === undefined ? undefined : offsetBytes + limitBytes,
        )
        return done({
          ...identity(path, file.version),
          bytes,
          nextOffsetBytes: offsetBytes + bytes.byteLength,
          eof: offsetBytes + bytes.byteLength >= file.bytes.byteLength,
        })
      },
      stat: async ({ path }) => (files.has(path) ? done(information(path)) : rejected('notFound')),
      write: async ({ path, bytes, expectedVersion, expected, mode }) => {
        if (expected !== undefined && !checksContent) return rejected('unsupported')
        writes.push({
          path,
          ...(expectedVersion === undefined ? {} : { expectedVersion }),
          ...(expected === undefined || expected === 'absent' ? {} : { digest: expected.digest }),
        })
        const previous = files.get(path)
        if (previous && expected !== undefined && expected !== 'absent') {
          const digest = digestOf(previous.bytes)
          if (digest !== expected.digest)
            return { ...rejected('conflict'), present: { digest, executable: false } }
        }
        if (mode !== 'create' && mode !== 'replace') return rejected('unsupported')
        if (mode !== 'create' && !previous) return rejected('notFound')
        if (
          (mode === 'create' && previous) ||
          (expectedVersion !== undefined && previous?.version !== expectedVersion)
        )
          return rejected('conflict')
        const version = String(Number(previous?.version ?? '0') + 1)
        files.set(path, { bytes: bytes.slice(), version })
        return done(identity(path, version))
      },
      commitBatch: async ({ entries }) => {
        if (!checksContent && entries.some(entry => 'expected' in entry))
          return rejected('unsupported')
        batches.push(entries)
        for (const entry of entries) {
          const there = files.get(entry.path)
          const isAsRead =
            'expected' in entry
              ? there !== undefined && digestOf(there.bytes) === entry.expected.digest
              : there?.version === entry.expectedVersion
          if (!isAsRead) return rejected('conflict')
        }
        const batch = { id: 'batch-original', generation: 'g' }
        const aside = {
          ...(keptOfBatch.length > 0 && { kept: keptOfBatch }),
          ...(leftoverOfBatch.length > 0 && { leftover: leftoverOfBatch }),
        }
        if (batchUnknown)
          return done({
            batch,
            kind: 'unknown',
            reason: 'effectUnknown',
            published: ['/a'],
            ...aside,
          })
        for (const entry of entries)
          files.set(entry.path, {
            bytes: entry.bytes.slice(),
            version: String(Number(files.get(entry.path)?.version ?? '0') + 1),
          })
        return done({
          batch,
          kind: 'committed',
          published: entries.map(entry => entry.path),
          ...aside,
        })
      },
      list: async () =>
        done({
          directory: identity('/'),
          entries: [...files.keys()].map(path => ({ ...information(path), name: path.slice(1) })),
          skipped: [],
          next: 'last',
        }),
      search: async request => {
        searches.push(request)
        const line = { number: 3, excerpt: 'the line' }
        return done({
          root: identity('/'),
          hits: [
            {
              path: `/${request.pattern.by}-hit`,
              object: { token: 'not-a-name' },
              type: 'file',
              ...(request.pattern.by === 'name' ? {} : { line }),
            },
          ],
          skipped: [
            { why: 'ignored', count: 2, first: ['/x', '/y'] },
            { why: 'unreadable', count: 4, first: ['/1', '/2', '/3', '/4'] },
          ],
          end: { kind: 'more', after: { path: 'a:b/c', line: 3 }, stopped: 'time' },
        })
      },
      mkdir: async ({ path, parents }) => {
        mkdirs.push({ path, parents: parents === true })
        if (path.endsWith('exists')) return rejected('conflict')
        return path.endsWith('refused') ? rejected('unsupported') : done(identity(path))
      },
      remove: async () => done({ removed: { token: 'removed' } }),
      move: async ({ path, target }) =>
        done({ source: { token: path }, target: identity(target.path) }),
      copy: async ({ path, target }) =>
        done({ source: { token: path }, target: identity(target.path) }),
      close: async ({ handle }) => done({ handle }),
      recoverBatch: async () => rejected(),
    },
  }
  return {
    environment,
    writes,
    mkdirs,
    batches,
    keptOfBatch,
    leftoverOfBatch,
    searches,
    puts,
    stored,
    originals,
    held,
    config: filesConstruction(),
    text: (path: string) =>
      new TextDecoder('utf-8', { ignoreBOM: true }).decode(files.get(path)?.bytes),
    set: (path: string, text: string, version = '1') =>
      files.set(path, { bytes: encoder.encode(text), version }),
    /** As a file system or a platform where a change cannot depend on the content. */
    withoutContentChecks: () => {
      checksContent = false
    },
    unknownBatch: () => {
      batchUnknown = true
    },
  }
}

/** The same files for a session that has read each of them as it is now. */
export function asRead(environment: FilesAuthorEnvironment): FilesAuthorEnvironment {
  return {
    ...environment,
    seen: {
      look: request => environment.files.read(request),
      since: async () => ({ kind: 'same' }),
      shown: () => undefined,
      notAllShown: () => undefined,
      attempts: 1,
    },
  }
}

export const OPEN_LIMITS = {
  openMaxBytes: 65_536,
  openVideoMaxBytes: 131_072,
  imageMaxWidth: 64,
  imageMaxHeight: 64,
  imageMaxDecodedBytes: 64 * 64 * 4,
  imageConcurrency: 1,
}

export function filesConstruction(overrides: Readonly<Record<string, number>> = {}): JsonValue {
  const values = {
    resultMaxBytes: 32_768,
    publishMaxBytes: 1_048_576,
    ...OPEN_LIMITS,
    ...overrides,
  }
  return {
    kind: 'object',
    entries: Object.entries(values).map(([key, value]) => ({
      key,
      value: { kind: 'number', lexeme: String(value) },
    })),
  }
}
