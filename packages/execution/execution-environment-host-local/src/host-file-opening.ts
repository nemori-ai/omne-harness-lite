import { constants } from 'node:fs'
import { lstat, open, type FileHandle } from 'node:fs/promises'
import type {
  EnvironmentBinding,
  FacilityResult,
  FileEffect,
  FileRequest,
  ObjectToken,
} from '@omne-harness/execution-environment-contract'
import {
  failed,
  gate,
  isHostPath,
  mapped,
  openCodes,
  pathWithoutTrailingSlash,
  reject,
  tokenOf,
  unknown,
  type CloseHandle,
  type FileStats,
  type Located,
  type ScopedPaths,
} from './host-paths.ts'

const noFollow: number | undefined = constants.O_NOFOLLOW

async function finalEntryIsOpened(
  path: string,
  opened: FileStats,
): Promise<'opened' | 'notDirectory' | 'unsupported' | 'conflict'> {
  const last = path.split(/[\\/]/u).findLast(segment => segment !== '')
  if (last === '.' || last === '..') return opened.isDirectory() ? 'opened' : 'notDirectory'
  const entry = await lstat(path, { bigint: true })
  if (entry.isSymbolicLink()) return 'unsupported'
  return entry.dev === opened.dev && entry.ino === opened.ino ? 'opened' : 'conflict'
}

async function refusalAfterOpen(
  requestId: string,
  path: string,
  opened: FileStats,
): Promise<FacilityResult<never> | undefined> {
  if (noFollow !== undefined) return undefined
  const final = await finalEntryIsOpened(path, opened)
  return final === 'opened' ? undefined : reject(requestId, final)
}

type FileUse = 'look' | 'read' | 'replace' | 'enter'

const effectOf = (use: FileUse): FileEffect => (use === 'look' || use === 'read' ? 'read' : 'write')

export type OpenedNamed = Readonly<{
  kind: 'handle'
  handle: FileHandle
  object: ObjectToken
  stat: FileStats
}>

function openFailure(requestId: string, error: unknown): FacilityResult<never> {
  return failed(requestId, mapped(openCodes, error) ?? 'unknown')
}

/** What a request names, taken from it before anything is waited for. */
export type NamedAsk = Readonly<{
  requestId: string
  path: string
  namedToken: string
  bindingKind: EnvironmentBinding['kind']
}>

export const askOf = ({ requestId, path, named, binding }: FileRequest<unknown>): NamedAsk => ({
  requestId,
  path,
  namedToken: named?.token ?? '',
  bindingKind: binding.kind,
})

export function namedRefusal({
  requestId,
  path,
  namedToken,
  bindingKind,
}: NamedAsk): FacilityResult<never> | undefined {
  if (bindingKind !== 'host_machine') return reject(requestId, 'unsupported')
  if (!isHostPath(path)) return reject(requestId, 'invalidInput')
  return namedToken === '' ? reject(requestId, 'notAuthorized') : undefined
}

export type Opening = Readonly<{
  paths: ScopedPaths
  close: CloseHandle
  /** Whether an open file with a second name below a root has it for good, not from a change under way. */
  isShared(path: string, file: FileHandle): Promise<boolean>
}>

export type OpenNamed = (
  ask: NamedAsk,
  flags: number,
  use: FileUse,
) => Promise<OpenedNamed | FacilityResult<never>>

/** Opens the object a request names, at its path and below the root of its effect, or tells why not. */
export function createOpenNamed({ paths, close, isShared }: Opening): OpenNamed {
  async function openLastSegment(
    requestId: string,
    located: Located,
    flags: number,
  ): Promise<FileHandle | FacilityResult<never>> {
    let opened: FileHandle
    try {
      opened = await located.parent.open(located.name, flags)
    } catch (error) {
      return openFailure(requestId, error)
    }
    try {
      const own = await opened.stat({ bigint: true })
      const parent = await located.parent.stat()
      if (own.dev === parent.dev) return opened
    } catch {
      await close(opened)
      return unknown(requestId)
    }
    await close(opened)
    return reject(requestId, 'notAuthorized')
  }

  async function openBelowRoot(
    requestId: string,
    opening: string,
    flags: number,
    effect: FileEffect,
  ): Promise<FileHandle | FacilityResult<never>> {
    const located = await paths(effect).locate(opening)
    if (!located.ok) return failed(requestId, located.failure)
    try {
      return await openLastSegment(requestId, located.value, flags)
    } finally {
      await close(located.value.parent)
    }
  }

  async function openPath(
    requestId: string,
    path: string,
    flags: number,
    effect: FileEffect,
  ): Promise<FileHandle | FacilityResult<never>> {
    const opening = pathWithoutTrailingSlash(path)
    if (!paths(effect).rooted) {
      try {
        return await open(opening, flags | (noFollow ?? 0))
      } catch (error) {
        return openFailure(requestId, error)
      }
    }
    const refusal = await gate(paths, requestId, [{ path, effect }])
    if (refusal !== undefined) return refusal
    return openBelowRoot(requestId, opening, flags, effect)
  }

  function slashOnNonDirectory(path: string, stat: FileStats): boolean {
    return path.length > 1 && path.endsWith('/') && !stat.isDirectory()
  }

  /** A file with a second name may be one outside the root. The count is read from the open
   *  descriptor, so the check cannot race with the open. */
  async function sharedBelowRoot(
    use: FileUse,
    path: string,
    handle: FileHandle,
    stat: FileStats,
  ): Promise<boolean> {
    if (use === 'look' || !paths(effectOf(use)).rooted) return false
    if (!stat.isFile() || stat.nlink <= 1n) return false
    return use === 'replace' || isShared(path, handle)
  }

  async function checkOpened(
    requestId: string,
    handle: FileHandle,
    path: string,
    namedToken: string,
    use: FileUse,
  ): Promise<OpenedNamed | FacilityResult<never>> {
    const stat = await handle.stat({ bigint: true })
    const object = tokenOf(stat)
    const refused = await refusalAfterOpen(requestId, pathWithoutTrailingSlash(path), stat)
    if (refused !== undefined) return refused
    if (slashOnNonDirectory(path, stat)) return reject(requestId, 'notDirectory')
    if (object.token !== namedToken) return reject(requestId, 'conflict')
    if (await sharedBelowRoot(use, path, handle, stat)) return reject(requestId, 'notAuthorized')
    return { kind: 'handle', handle, object, stat }
  }

  const openNamed: OpenNamed = async (ask, flags, use) => {
    const { requestId, path, namedToken } = ask
    const early = namedRefusal(ask)
    if (early !== undefined) return early
    const handle = await openPath(requestId, path, flags, effectOf(use))
    if ('kind' in handle) return handle
    let checked: OpenedNamed | FacilityResult<never>
    try {
      checked = await checkOpened(requestId, handle, path, namedToken, use)
    } catch {
      checked = unknown(requestId)
    }
    if (checked.kind !== 'handle') await close(handle)
    return checked
  }

  return openNamed
}
