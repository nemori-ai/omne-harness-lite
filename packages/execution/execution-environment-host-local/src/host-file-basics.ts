import { constants } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { dirname } from 'node:path'
import type {
  FacilityResult,
  FileIdentity,
  FileSystemFacility,
  FileVersion,
} from '@omne-harness/execution-environment-contract'
import type { FileChanges } from './content-swap/file-changes.ts'
import { createFlags } from './content-swap/held-directory.ts'
import { isByteCount, readRange } from './file-range.ts'
import type { FilesOwner } from './files-backend.ts'
import { askOf, namedRefusal, type NamedAsk, type OpenNamed } from './host-file-opening.ts'
import { strayed } from './strays.ts'
import { syncNames } from './sync-names.ts'
import {
  changeFailure,
  createCodes,
  errorCode,
  failed,
  gate,
  mapped,
  reject,
  tokenOf,
  unknown,
  versionOf,
  type ScopedPaths,
} from './host-paths.ts'

function conditionsFit({
  mode,
  expected,
  expectedVersion,
}: Parameters<FileSystemFacility<unknown>['write']>[0]): boolean {
  if (expected !== undefined && expectedVersion !== undefined) return false
  return mode === 'create'
    ? expectedVersion === undefined && (expected === undefined || expected === 'absent')
    : expected !== 'absent'
}

const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW

async function writeAll(handle: FileHandle, bytes: Uint8Array): Promise<boolean> {
  let offset = 0
  while (offset < bytes.byteLength) {
    const { bytesWritten } = await handle.write(bytes, offset)
    if (bytesWritten <= 0) return false
    offset += bytesWritten
  }
  return true
}

type BasicInput = Readonly<{
  paths: ScopedPaths
  openNamed: OpenNamed
  owner: FilesOwner
  changes?: FileChanges | undefined
}>

/** Writes straight at the name: over a file in place, on no condition of its content, or into a new one. */
function plainWrites({ paths, openNamed, owner }: BasicInput) {
  async function replace(
    ask: NamedAsk,
    bytes: Uint8Array,
    expectedVersion: FileVersion | undefined,
  ): Promise<FacilityResult<FileIdentity>> {
    const { requestId } = ask
    const opened = await openNamed(ask, constants.O_RDWR, 'replace')
    if (opened.kind !== 'handle') return opened

    if (expectedVersion !== undefined && versionOf(opened.stat) !== expectedVersion) {
      await owner.close(opened.handle)
      return reject(requestId, 'conflict')
    }
    try {
      await opened.handle.truncate(0)
      if (!(await writeAll(opened.handle, bytes))) {
        await owner.close(opened.handle)
        return unknown(requestId)
      }
      await opened.handle.sync()
      const version = versionOf(await opened.handle.stat({ bigint: true }))
      const handle = owner.issue(opened.object)
      await owner.closeIssued(opened.handle, handle)
      return { kind: 'done', requestId, value: { object: opened.object, handle, version } }
    } catch {
      await owner.close(opened.handle)
      return unknown(requestId)
    }
  }

  async function finishCreate(
    requestId: string,
    created: FileHandle,
    bytes: Uint8Array,
    keepName: () => Promise<boolean>,
  ): Promise<FacilityResult<FileIdentity>> {
    try {
      if (!(await keepName()) || !(await writeAll(created, bytes))) {
        await owner.close(created)
        return unknown(requestId)
      }
      await created.sync()
      const stat = await created.stat({ bigint: true })
      const object = tokenOf(stat)
      const handle = owner.issue(object)
      await owner.closeIssued(created, handle)
      return { kind: 'done', requestId, value: { object, handle, version: versionOf(stat) } }
    } catch {
      await owner.close(created)
      return unknown(requestId)
    }
  }

  async function createBelowRoot(
    { requestId, path, namedToken }: NamedAsk,
    bytes: Uint8Array,
  ): Promise<FacilityResult<FileIdentity>> {
    const refusal = await gate(paths, requestId, [{ path, effect: 'write' }])
    if (refusal !== undefined) return refusal
    const located = await paths('write').locate(path)
    if (!located.ok) return failed(requestId, located.failure)
    const { parent, name, isRoot } = located.value
    try {
      if (isRoot) return reject(requestId, 'conflict')
      if (tokenOf(await parent.stat()).token !== namedToken) return reject(requestId, 'conflict')
      const created = await parent.open(name, createFlags)
      return await finishCreate(requestId, created, bytes, async () => {
        await parent.sync()
        return true
      })
    } catch (error) {
      const reason = mapped(createCodes, error)
      return reason ? reject(requestId, reason) : unknown(requestId)
    } finally {
      await owner.close(parent)
    }
  }

  async function create(ask: NamedAsk, bytes: Uint8Array): Promise<FacilityResult<FileIdentity>> {
    const { requestId, path, namedToken } = ask
    const early = namedRefusal(ask)
    if (early !== undefined) return early
    if (path.length > 1 && path.endsWith('/')) return reject(requestId, 'invalidInput')

    if (paths('write').rooted) return createBelowRoot(ask, bytes)

    const parentPath = dirname(path)
    const parent = await openNamed(
      { ...ask, path: `${parentPath}/` },
      constants.O_RDONLY | constants.O_DIRECTORY,
      'enter',
    )
    if (parent.kind !== 'handle') return parent
    await owner.close(parent.handle)

    let created: FileHandle
    try {
      created = await open(
        path,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
        0o666,
      )
    } catch (error) {
      const reason = mapped(createCodes, error)
      return reason ? reject(requestId, reason) : unknown(requestId)
    }

    return finishCreate(requestId, created, bytes, async () => {
      const directory = await open(parentPath, directoryFlags)
      try {
        if (tokenOf(await directory.stat({ bigint: true })).token !== namedToken) {
          strayed(path)
          return false
        }
        await syncNames(directory)
        return true
      } finally {
        await owner.close(directory)
      }
    })
  }

  return { replace, create }
}

export type BasicFiles = Pick<FileSystemFacility<unknown>, 'read' | 'stat' | 'write'>

/** Reading, looking at and writing one file through the file system of this process. */
export function createBasicFiles(input: BasicInput): BasicFiles {
  const { openNamed, owner, changes } = input
  const { replace, create } = plainWrites(input)

  return {
    async read(request) {
      const ask = askOf(request)
      const { requestId, path } = ask
      const { offsetBytes, limitBytes } = request
      await owner.drain()
      if (!isByteCount(offsetBytes) || !isByteCount(limitBytes))
        return reject(requestId, 'invalidInput')
      if (changes && namedRefusal(ask) === undefined) await changes.settle(path)
      const opened = await openNamed(ask, constants.O_RDONLY, 'read')
      if (opened.kind !== 'handle') return opened

      try {
        if (opened.stat.isDirectory()) {
          await owner.close(opened.handle)
          return reject(requestId, 'unsupported')
        }
        const start = offsetBytes ?? 0
        const { bytes, eof } = await readRange(opened.handle, start, limitBytes)
        const handle = owner.issue(opened.object)
        await owner.closeIssued(opened.handle, handle)
        return {
          kind: 'done',
          requestId,
          value: {
            object: opened.object,
            handle,
            version: versionOf(opened.stat),
            bytes,
            nextOffsetBytes: start + bytes.byteLength,
            eof,
          },
        }
      } catch (error) {
        await owner.close(opened.handle)
        if (errorCode(error) === 'EISDIR') return reject(requestId, 'unsupported')
        return unknown(requestId)
      }
    },

    async stat(request) {
      const ask = askOf(request)
      const { requestId } = ask
      await owner.drain()
      const opened = await openNamed(ask, constants.O_RDONLY, 'look')
      if (opened.kind !== 'handle') return opened

      let contentChecked = {}
      try {
        if (request.contentChecked && changes)
          contentChecked = { contentChecked: await changes.offered(opened.handle) }
      } catch (error) {
        await owner.close(opened.handle)
        return failed(requestId, changeFailure(error))
      }
      const handle = owner.issue(opened.object)
      await owner.closeIssued(opened.handle, handle)
      return {
        kind: 'done',
        requestId,
        value: {
          object: opened.object,
          handle,
          version: versionOf(opened.stat),
          type: opened.stat.isDirectory() ? 'directory' : 'file',
          sizeBytes: Number(opened.stat.size),
          modifiedMs: Number(opened.stat.mtimeMs),
          ...contentChecked,
        },
      }
    },

    async write(request) {
      const ask = askOf(request)
      const { requestId, namedToken } = ask
      const bytes = Uint8Array.from(request.bytes)
      const { mode, expectedVersion } = request
      const taken = { ...request, named: { token: namedToken }, bytes }
      await owner.drain()
      if (!conditionsFit(taken)) return reject(requestId, 'invalidInput')
      const plainCreate = () => create(ask, bytes)
      if (changes === undefined)
        return mode === 'create' ? plainCreate() : replace(ask, bytes, expectedVersion)
      return namedRefusal(ask) ?? changes.write(taken, plainCreate)
    },
  }
}
