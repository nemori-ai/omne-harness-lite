import type { ExpectedContent, FileDigest } from '@omne-harness/execution-environment-contract'
import type { FileStamp } from '@omne-harness/tool-contract'
import type { ToolEnvironmentValue } from './author-environment.ts'
import { COMPARED_BYTES, type FileTouches, type KnownContent } from './file-touches.ts'

type Files = ToolEnvironmentValue['files']
type Looked = Readonly<{ version: string; isDirectory: boolean; stamp: FileStamp }>
type Condition = Readonly<{
  expected?: ExpectedContent | 'absent'
  expectedVersion?: string | null
}>

const seenAtMs = () =>
  /* wall-clock: observation-time -- Puts what several calls did with one file in order. */ Date.now()

function lookingAt(files: Files) {
  const stamped = new Map<string, Looked>()

  async function lookedAt(path: string): Promise<Looked | undefined> {
    const looked = await files.stat({ path }).catch(() => undefined)
    if (looked?.kind !== 'done') return undefined
    const { version, type, sizeBytes, modifiedMs } = looked.value
    return { version, isDirectory: type === 'directory', stamp: { sizeBytes, modifiedMs } }
  }

  /** The size and time of the very version read or written; none when the file changed since. */
  async function stampOf(path: string, version?: string): Promise<FileStamp | null> {
    const seen = stamped.get(path)
    if (seen !== undefined && seen.version === version) return seen.stamp
    const looked = await lookedAt(path)
    if (looked === undefined || (version !== undefined && looked.version !== version)) return null
    stamped.set(path, looked)
    return looked.stamp
  }

  return { lookedAt, stampOf }
}

/** What a write is about to put away: known from what this call has read, else looked at first. */
async function contentBefore(
  { files, touches }: Readonly<{ files: Files; touches: FileTouches }>,
  path: string,
  { expected, expectedVersion }: Condition,
): Promise<KnownContent | FileDigest | 'absent' | null> {
  if (expected === 'absent' || expectedVersion === null) return 'absent'
  const isThatOne = (content: KnownContent | undefined): content is KnownContent =>
    content !== undefined &&
    (expected === undefined
      ? expectedVersion === undefined || expectedVersion === content.version
      : expected.digest === content.digest)
  const known = touches.known(path)
  if (isThatOne(known)) return known
  if (expected !== undefined) return expected.digest
  const read = await files.read({ path, limitBytes: COMPARED_BYTES }).catch(() => undefined)
  if (read?.kind !== 'done') return null
  touches.page(path, 0, read.value)
  const there = touches.known(path)
  return isThatOne(there) ? there : null
}

/** The same files, and what is done with them goes into the touches of the call. */
export function touchingFiles(files: Files, touches: FileTouches): Files {
  if (!touches.enabled) return files
  const { lookedAt, stampOf } = lookingAt(files)
  const before = (path: string, condition: Condition) =>
    contentBefore({ files, touches }, path, condition)

  return Object.freeze({
    ...files,
    async read(request) {
      const atMs = seenAtMs()
      const result = await files.read(request)
      if (result.kind !== 'done') return result
      const { path, offsetBytes = 0 } = request
      const { version } = result.value
      touches.page(path, offsetBytes, result.value)
      touches.read(path, result.verifiedDirectories ?? [], {
        atMs,
        version,
        stamp: await stampOf(path, version),
      })
      return result
    },
    async write(request) {
      const { path, bytes, mode } = request
      const old = mode === 'create' ? 'absent' : await before(path, request)
      const result = await files.write(request)
      const atMs = seenAtMs()
      if (result.kind === 'done')
        touches.written(path, result.verifiedDirectories ?? [], {
          atMs,
          before: old,
          bytes,
          stamp: await stampOf(path, result.value.version),
        })
      return result
    },
    async remove(request) {
      const there = await lookedAt(request.path)
      const result = await files.remove(request)
      if (result.kind === 'done')
        touches.removed(request.path, result.verifiedDirectories ?? [], {
          atMs: seenAtMs(),
          isDirectory: there?.isDirectory ?? request.recursive,
        })
      return result
    },
    async move(request) {
      const result = await files.move(request)
      const atMs = seenAtMs()
      if (result.kind !== 'done') return result
      const to = request.target.path
      const { isDirectory = false, stamp = null } = (await lookedAt(to)) ?? {}
      const found = { atMs, isDirectory, stamp }
      touches.moved({ from: request.path, to }, result.verifiedDirectories ?? [], found)
      return result
    },
    async copy(request) {
      const result = await files.copy(request)
      const atMs = seenAtMs()
      if (result.kind === 'done')
        touches.written(request.target.path, result.verifiedDirectories ?? [], {
          atMs,
          before: request.replace ? null : 'absent',
          bytes: null,
          stamp: await stampOf(request.target.path),
        })
      return result
    },
    async commitBatch(request) {
      const olds = new Map<string, Awaited<ReturnType<typeof before>>>()
      for (const entry of request.entries) olds.set(entry.path, await before(entry.path, entry))
      const result = await files.commitBatch(request)
      const atMs = seenAtMs()
      if (result.kind !== 'done') return result
      for (const { path, bytes } of request.entries)
        if (result.value.published.includes(path))
          touches.written(path, result.verifiedDirectories ?? [], {
            atMs,
            before: olds.get(path) ?? null,
            bytes,
            stamp: await stampOf(path),
          })
      return result
    },
  } satisfies Files)
}
