import type { ExpectedContent, FileDigest } from '@omne-harness/execution-environment-contract'
import type { FileStamp } from '@omne-harness/tool-contract'
import type { ToolEnvironmentValue } from './author-environment.ts'
import { openedFor, type FileTouches } from './file-touches.ts'
import { COMPARED_BYTES, type KnownContent } from './known-contents.ts'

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

const opened = (
  { verifiedDirectories = [] }: Readonly<{ verifiedDirectories?: readonly string[] }>,
  ...paths: readonly string[]
) => openedFor(verifiedDirectories, paths)

type Answer = Awaited<ReturnType<Files['write' | 'remove' | 'move' | 'copy' | 'commitBatch']>>

const isUnknown = (answer: Answer) =>
  answer.kind === 'unknown' || (answer.kind === 'rejected' && answer.reason === 'effectUnknown')

/** The same files, and what is done with them goes into the touches of the call. What is only looked at does not, until it is shown. */
export function touchingFiles(
  files: Files,
  touches: FileTouches,
): Readonly<{ files: Files; look: Files['read'] }> {
  if (!touches.enabled) return { files, look: files.read }
  const { lookedAt, stampOf } = lookingAt(files)
  const before = (path: string, condition: Condition) =>
    contentBefore({ files, touches }, path, condition)

  /** Until it has ended, and when it is not known whether it was made, the touches of the call are not whole. */
  const changing = <T extends Answer>(change: () => Promise<T>): Promise<T> =>
    touches.changing(async () => {
      try {
        const answer = await change()
        if (isUnknown(answer)) touches.unsure()
        return answer
      } catch (error) {
        touches.unsure()
        throw error
      }
    })

  const look: Files['read'] = async request => {
    const atMs = seenAtMs()
    const result = await files.read(request)
    if (result.kind !== 'done') return result
    const { path, offsetBytes = 0 } = request
    const { version } = result.value
    touches.page(path, offsetBytes, result.value)
    const stamp = await stampOf(path, version)
    touches.looked(path, opened(result, path), { atMs, version, stamp })
    return result
  }

  const touching = Object.freeze({
    ...files,
    async read(request) {
      const result = await look(request)
      if (result.kind === 'done') touches.shown(request.path)
      return result
    },
    write: request =>
      changing(async () => {
        const { path, bytes, mode } = request
        const old = mode === 'create' ? 'absent' : await before(path, request)
        const result = await files.write(request)
        const atMs = seenAtMs()
        if (result.kind === 'done')
          touches.written(path, opened(result, path), {
            atMs,
            before: old,
            bytes,
            stamp: await stampOf(path, result.value.version),
          })
        return result
      }),
    remove: request =>
      changing(async () => {
        const there = await lookedAt(request.path)
        const result = await files.remove(request)
        if (result.kind === 'done')
          touches.removed(request.path, opened(result, request.path), {
            atMs: seenAtMs(),
            isDirectory: there?.isDirectory ?? request.recursive,
          })
        return result
      }),
    move: request =>
      changing(async () => {
        const result = await files.move(request)
        const atMs = seenAtMs()
        if (result.kind !== 'done') return result
        const to = request.target.path
        const { isDirectory = null, stamp = null } = (await lookedAt(to)) ?? {}
        const found = { atMs, isDirectory, stamp }
        touches.moved({ from: request.path, to }, opened(result, request.path, to), found)
        return result
      }),
    copy: request =>
      changing(async () => {
        const result = await files.copy(request)
        const atMs = seenAtMs()
        if (result.kind === 'done')
          touches.written(request.target.path, opened(result, request.path, request.target.path), {
            atMs,
            before: request.replace ? null : 'absent',
            bytes: null,
            stamp: await stampOf(request.target.path),
          })
        return result
      }),
    commitBatch: request =>
      changing(async () => {
        const olds = new Map<string, Awaited<ReturnType<typeof before>>>()
        for (const entry of request.entries) olds.set(entry.path, await before(entry.path, entry))
        const result = await files.commitBatch(request)
        const atMs = seenAtMs()
        if (result.kind !== 'done') return result
        // Where it stopped at a conflict it changed nothing past what it published.
        if (result.value.kind === 'unknown' && result.value.reason !== 'conflict') touches.unsure()
        const by = opened(result, ...request.entries.map(({ path }) => path))
        for (const { path, bytes } of request.entries)
          if (result.value.published.includes(path))
            touches.written(path, by, {
              atMs,
              before: olds.get(path) ?? null,
              bytes,
              stamp: await stampOf(path),
            })
        return result
      }),
  } satisfies Files)
  return { files: touching, look }
}
