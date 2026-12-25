import {
  isListPosition,
  outsideReads,
  pageLimit,
  rejectSearch,
  searchAsked,
} from './file-search/ask.ts'
import { descriptorDirectory, entryNames, unreadOf } from './file-search/descriptor-directory.ts'
import { byBytes, childPath } from './file-search/names.ts'
import { createSkips } from './file-search/skips.ts'
import { walkSearch } from './file-search/walk.ts'
import { leftoverOf, refusedFor, type FileChanges } from './content-swap/file-changes.ts'
import type { Cleared, NameGuard, Place, Uncleared } from './content-swap/name-guard.ts'
import { canLink } from './content-swap/change-support.ts'
import { sideNames, sidesFrom } from './content-swap/side-names.ts'
import { linkInPlace, renameInPlace, unlinkOwn } from './content-swap/staged-file.ts'
import { openDirectories, openFileDirectory } from './open-file-directory.ts'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, rename, rmdir, unlink } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import {
  fileEffects,
  type EnvironmentBinding,
  type FacilityResult,
  type FileEffect,
  type FileIdentity,
  type FileEntry,
  type FileInformation,
  type FileRequest,
  type FilesScope,
  type FileSystemFacility,
  type FileTarget,
  type FileVersion,
  type HandleGeneration,
  type ObjectToken,
  type ScopedFileOperation,
} from '@omne-harness/execution-environment-contract'
import {
  changeFailure,
  directoryFlags,
  errorCode,
  fail,
  failed,
  fdPath,
  gate,
  isHostPath,
  mapped,
  ok,
  openCodes,
  reject,
  renameCodes,
  tokenOf,
  typeOf,
  unknown,
  versionOf,
  type CloseHandle,
  type Failure,
  type FileStats,
  type Located,
  type ScopedPaths,
  type Target,
  type Outcome,
} from './host-paths.ts'

export type HostFilesLimits = Readonly<{
  listPageLimit: number
  searchEntryBudget: number
  searchTimeMs: number
  searchFileBytes: number
  /** How long a change waits for the one before it on the same name. */
  writeWaitMs: number
  overwrittenRetainedBytes: number
  overwrittenKeepMs: number
  /** An expression to look for lines by: how many characters it has, and how many instructions it compiles to. */
  searchExpressionLength: number
  searchExpressionSize: number
}>

export const defaultHostFilesLimits: HostFilesLimits = Object.freeze({
  listPageLimit: 1000,
  searchEntryBudget: 10_000,
  searchTimeMs: 2_000,
  searchFileBytes: 8 * 1024 * 1024,
  writeWaitMs: 10_000,
  overwrittenRetainedBytes: 256 * 1024 * 1024,
  overwrittenKeepMs: 14 * 24 * 60 * 60 * 1000,
  searchExpressionLength: 512,
  searchExpressionSize: 1024,
})

export function hostFilesLimits(overrides: Partial<HostFilesLimits> = {}): HostFilesLimits {
  const limits = { ...defaultHostFilesLimits, ...overrides }
  for (const [name, value] of Object.entries(limits))
    if (!Number.isSafeInteger(value) || value < 1)
      throw new RangeError(`${name} must be a positive safe integer`)
  return Object.freeze(limits)
}

/** The paths of a request, each with the effect the operation has on it. */
function targetsOf(
  operation: ScopedFileOperation,
  path: string,
  target?: string,
): readonly Target[] {
  const effects: Readonly<{ path: FileEffect; target?: FileEffect }> = fileEffects[operation]
  const source: Target = { path, effect: effects.path }
  return target === undefined || effects.target === undefined
    ? [source]
    : [source, { path: target, effect: effects.target }]
}

export type FileTreeEnvironment = Readonly<{
  paths: ScopedPaths
  scope: FilesScope
  limits: HostFilesLimits
  guard: NameGuard
  changes: FileChanges
  close: CloseHandle
  issue(object: ObjectToken): HandleGeneration
  drain(): Promise<void>
}>

export type FileTree = Pick<
  FileSystemFacility<unknown>,
  'list' | 'search' | 'mkdir' | 'remove' | 'move' | 'copy'
>

async function clearedNames(guard: NameGuard, directory: FileHandle, listed: readonly string[]) {
  if (!(await guard.settleAll(directory, listed))) return listed
  const { names } = await entryNames(directory)
  return names.some(name => sidesFrom(name, names) !== undefined) ? undefined : names
}

async function entryAt(
  directory: FileHandle,
  name: string,
): Promise<Outcome<FileStats | undefined>> {
  try {
    return ok(await lstat(fdPath(directory, name), { bigint: true }))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return ok(undefined)
    return fail(mapped(openCodes, error) ?? 'unknown')
  }
}

type EndpointRequest = FileRequest<unknown> & {
  readonly target: FileTarget
  readonly replace: boolean
  readonly expectedVersion?: FileVersion
}

async function checkSource(
  request: EndpointRequest,
  source: Located,
): Promise<FileStats | FacilityResult<never>> {
  const { requestId } = request
  if (source.isRoot) return reject(requestId, 'notAuthorized')
  const entry = await entryAt(source.parent, source.name)
  if (!entry.ok) return failed(requestId, entry.failure, 'notFound')
  const stat = entry.value
  if (stat === undefined) return reject(requestId, 'notFound')
  if (tokenOf(stat).token !== request.named?.token) return reject(requestId, 'conflict')
  if (request.expectedVersion !== undefined && versionOf(stat) !== request.expectedVersion)
    return reject(requestId, 'conflict')
  return stat
}

async function checkTarget(
  request: EndpointRequest,
  target: Located,
): Promise<Readonly<{ stat: FileStats | undefined }> | FacilityResult<never>> {
  const { requestId } = request
  if (target.isRoot) return reject(requestId, 'notAuthorized')
  const entry = await entryAt(target.parent, target.name)
  if (!entry.ok) return failed(requestId, entry.failure, 'notFound')
  const stat = entry.value
  const named = request.target.named?.token
  if (stat !== undefined) {
    if (!request.replace || tokenOf(stat).token !== named) return reject(requestId, 'conflict')
  } else if (tokenOf(await target.parent.stat({ bigint: true })).token !== named) {
    return reject(requestId, 'conflict')
  }
  return { stat }
}

type ListedPage = Omit<
  Extract<Awaited<ReturnType<FileTree['list']>>, { kind: 'done' }>['value'],
  'directory'
>

async function pump(from: FileHandle, to: FileHandle): Promise<void> {
  const buffer = Buffer.allocUnsafe(64 * 1024)
  let position = 0
  for (;;) {
    const { bytesRead } = await from.read(buffer, 0, buffer.length, position)
    if (bytesRead === 0) return
    let written = 0
    while (written < bytesRead) {
      const { bytesWritten } = await to.write(buffer, written, bytesRead - written)
      if (bytesWritten <= 0) throw new Error('a write made no progress')
      written += bytesWritten
    }
    position += bytesRead
  }
}

const createFlags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW

/** `link` fails when the target exists, so a file is never replaced; then the old name goes. */
async function giveName(
  requestId: string,
  { source, target }: Readonly<{ source: Located; target: Located }>,
  isRename: boolean,
): Promise<FacilityResult<never> | undefined> {
  const from = fdPath(source.parent, source.name)
  const to = fdPath(target.parent, target.name)
  try {
    await (isRename ? rename(from, to) : link(from, to))
  } catch (error) {
    return failed(requestId, changeFailure(error, isRename ? renameCodes : undefined), 'notFound')
  }
  return isRename
    ? undefined
    : unlink(from).then(
        () => undefined,
        () => unknown(requestId),
      )
}

type Removed = Awaited<ReturnType<FileSystemFacility<unknown>['remove']>>

const removedWith = (result: Removed, visit: object, cleared: Cleared): Removed =>
  result.kind === 'done'
    ? { ...result, ...visit, value: { ...result.value, ...leftoverOf(cleared) } }
    : result

/** Between looking at the two names and changing them nobody else may, so they are looked at again once alone. */
async function aloneBetween<T, C = never>(
  guard: NameGuard,
  request: EndpointRequest,
  { source, target }: Readonly<{ source: Located; target: Located }>,
  work: (uncleared: Uncleared | undefined) => Promise<FacilityResult<T> | C>,
): Promise<FacilityResult<T> | C> {
  const answer = await guard.alone([source, target], async ({ uncleared }) => {
    const stat = await checkSource(request, source)
    if ('kind' in stat) return stat
    const checked = await checkTarget(request, target)
    return 'kind' in checked ? checked : work(uncleared)
  })
  return answer ?? reject(request.requestId, 'unavailable')
}

export function createHostFileTree(env: FileTreeEnvironment): FileTree {
  const { paths, limits } = env

  const unboundedVisit = (effect: FileEffect, request: FileRequest<unknown>) =>
    paths(effect).rooted ? undefined : request.observeDirectory

  const identityOf = (stat: FileStats): FileIdentity => {
    const object = tokenOf(stat)
    return { object, handle: env.issue(object), version: versionOf(stat) }
  }

  const informationOf = (stat: FileStats): FileInformation => ({
    ...identityOf(stat),
    type: typeOf(stat),
    sizeBytes: Number(stat.size),
    modifiedMs: Number(stat.mtimeMs),
  })

  /** The checks before an operation touches anything: binding, paths, names, then the scope. */
  async function begin(
    operation: ScopedFileOperation,
    request: Readonly<{ requestId: string; binding: EnvironmentBinding } & FileTarget> & {
      readonly target?: FileTarget
    },
  ): Promise<FacilityResult<never> | undefined> {
    const { requestId, target } = request
    const targets = targetsOf(operation, request.path, target?.path)
    const nameds = target === undefined ? [request.named] : [request.named, target.named]
    if (request.binding.kind !== 'host_machine') return reject(requestId, 'unsupported')
    if (!targets.every(target => isHostPath(target.path))) return reject(requestId, 'invalidInput')
    if (nameds.some(named => named === null || named.token === ''))
      return reject(requestId, 'notAuthorized')
    await env.drain()
    return gate(paths, requestId, targets)
  }

  async function identityAt(
    directory: FileHandle,
    name: string,
  ): Promise<FileIdentity | undefined> {
    try {
      return identityOf(await lstat(fdPath(directory, name), { bigint: true }))
    } catch {
      return undefined
    }
  }

  /** The entries after a name, looked at one by one until the page is full. */
  async function pageOf(
    directory: FileHandle,
    asked: Readonly<{ path: string; after: string | undefined; limit: number }>,
  ): Promise<ListedPage> {
    const { path, after, limit } = asked
    const listed = await entryNames(directory)
    const settled = await env.guard.settleAll(directory, listed.names)
    const { names, undecodable } = settled ? await entryNames(directory) : listed
    const outside = outsideReads(env.scope, path)
    const skips = createSkips()
    // Names that are not UTF-8 have no place in the order, so they are told of once, on the first page.
    if (after === undefined)
      for (const name of undecodable) skips.add('nameNotUtf8', childPath(path, name))
    const entries: FileEntry[] = []
    let last: string | undefined
    for (const name of names) {
      if (after !== undefined && byBytes(name, after) <= 0) continue
      if (entries.length === limit)
        return { entries, skipped: skips.all(), ...(last && { next: last }) }
      last = name
      if (outside(childPath(path, name))) skips.add('outsideScope', childPath(path, name))
      else {
        const found = await lstat(fdPath(directory, name), { bigint: true }).catch(unreadOf)
        if (typeof found !== 'string') entries.push({ ...informationOf(found), name })
        else if (found !== 'gone') skips.add(found, childPath(path, name))
      }
    }
    return { entries, skipped: skips.all() }
  }

  async function list(
    request: Parameters<FileSystemFacility<unknown>['list']>[0],
  ): ReturnType<FileSystemFacility<unknown>['list']> {
    const { requestId } = request
    const early = await begin('list', request)
    if (early !== undefined) return early
    const limit = pageLimit(request.limit, limits.listPageLimit)
    const { after } = request
    if (limit === undefined || !isListPosition(after)) return reject(requestId, 'invalidInput')
    const opened = await paths('read').openDirectory(request.path, 'target')
    if (!opened.ok) return failed(requestId, opened.failure, 'unresolved')
    const directory = opened.value
    try {
      const stat = await directory.stat({ bigint: true })
      if (tokenOf(stat).token !== request.named?.token) return reject(requestId, 'conflict')
      const visit = await openFileDirectory(directory, unboundedVisit('read', request))
      const page = await pageOf(directory, { path: request.path, after, limit })
      return { kind: 'done', requestId, ...visit, value: { directory: identityOf(stat), ...page } }
    } catch {
      return unknown(requestId)
    } finally {
      await env.close(directory)
    }
  }

  async function search(
    request: Parameters<FileSystemFacility<unknown>['search']>[0],
  ): ReturnType<FileSystemFacility<unknown>['search']> {
    const { requestId } = request
    const early = await begin('search', request)
    if (early !== undefined) return early
    const asked = searchAsked(request, env)
    if (typeof asked === 'string') return rejectSearch(requestId, asked)
    const opened = await paths('read').openDirectory(request.path, 'target')
    if (!opened.ok) return failed(requestId, opened.failure, 'notFound')
    const start = opened.value
    try {
      const stat = await start.stat({ bigint: true })
      if (tokenOf(stat).token !== request.named?.token) return reject(requestId, 'conflict')
      const visit = await openFileDirectory(start, unboundedVisit('read', request))
      const { rooted } = paths('read')
      const within = { close: env.close, rooted, device: stat.dev }
      const directory = descriptorDirectory(start, await entryNames(start), within)
      const value = { root: identityOf(stat), ...(await walkSearch(directory, asked)) }
      return { kind: 'done', requestId, ...visit, value }
    } catch {
      return unknown(requestId)
    } finally {
      await env.close(start)
    }
  }

  async function newDirectoryIdentity(parent: FileHandle, name: string, observe?: true) {
    let made: FileHandle
    try {
      made = await open(fdPath(parent, name), directoryFlags)
    } catch {
      return undefined
    }
    try {
      return {
        value: identityOf(await made.stat({ bigint: true })),
        ...(await openFileDirectory(made, observe)),
      }
    } catch {
      return undefined
    } finally {
      await env.close(made)
    }
  }

  async function mkdirOne(
    request: Parameters<FileSystemFacility<unknown>['mkdir']>[0],
  ): ReturnType<FileSystemFacility<unknown>['mkdir']> {
    const { requestId } = request
    const located = await paths('write').locate(request.path)
    if (!located.ok) return failed(requestId, located.failure, 'notFound')
    const { parent, name, isRoot } = located.value
    try {
      if (isRoot) return reject(requestId, 'conflict')
      if (tokenOf(await parent.stat({ bigint: true })).token !== request.named?.token)
        return reject(requestId, 'conflict')
      try {
        await mkdir(fdPath(parent, name))
      } catch (error) {
        return failed(requestId, changeFailure(error), 'notFound')
      }
      const made = await newDirectoryIdentity(parent, name, unboundedVisit('write', request))
      return made === undefined ? unknown(requestId) : { kind: 'done', requestId, ...made }
    } catch {
      return unknown(requestId)
    } finally {
      await env.close(parent)
    }
  }

  async function mkdirChain(
    request: Parameters<FileSystemFacility<unknown>['mkdir']>[0],
  ): ReturnType<FileSystemFacility<unknown>['mkdir']> {
    const { requestId } = request
    const found = await paths('write').nearestAncestor(request.path)
    if (!found.ok) return failed(requestId, found.failure, 'notFound')
    let current = found.value.ancestor
    let made = 0
    try {
      if (tokenOf(await current.stat({ bigint: true })).token !== request.named?.token)
        return reject(requestId, 'conflict')
      if (found.value.rest.length === 0) return reject(requestId, 'conflict')
      for (const name of found.value.rest) {
        try {
          await mkdir(fdPath(current, name))
        } catch (error) {
          return made === 0
            ? failed(requestId, changeFailure(error), 'notFound')
            : unknown(requestId)
        }
        made++
        const next = await open(fdPath(current, name), directoryFlags)
        await env.close(current)
        current = next
      }
      return {
        kind: 'done',
        requestId,
        ...(await openFileDirectory(current, unboundedVisit('write', request))),
        value: identityOf(await current.stat({ bigint: true })),
      }
    } catch {
      return unknown(requestId)
    } finally {
      await env.close(current)
    }
  }

  async function mkdirRequest(
    request: Parameters<FileSystemFacility<unknown>['mkdir']>[0],
  ): ReturnType<FileSystemFacility<unknown>['mkdir']> {
    const early = await begin('mkdir', request)
    if (early !== undefined) return early
    return request.parents ? mkdirChain(request) : mkdirOne(request)
  }

  async function verifyTree(directory: FileHandle, dev: bigint): Promise<Failure | undefined> {
    let listing: Awaited<ReturnType<typeof entryNames>>
    try {
      listing = await entryNames(directory)
    } catch {
      return 'unknown'
    }
    if (listing.undecodable.length > 0) return 'unsupported'
    const names = await clearedNames(env.guard, directory, listing.names)
    if (names === undefined) return 'unavailable'
    for (const name of names) {
      let info: FileStats
      try {
        info = await lstat(fdPath(directory, name), { bigint: true })
      } catch {
        return 'unknown'
      }
      if (!info.isDirectory()) continue
      if (info.dev !== dev) return 'notAuthorized'
      let child: FileHandle
      try {
        child = await open(fdPath(directory, name), directoryFlags)
      } catch {
        return 'unknown'
      }
      try {
        const inner = await verifyTree(child, dev)
        if (inner !== undefined) return inner
      } finally {
        await env.close(child)
      }
    }
    return undefined
  }

  async function deleteTree(directory: FileHandle, dev: bigint): Promise<boolean> {
    for (const name of (await entryNames(directory)).names) {
      const info = await lstat(fdPath(directory, name), { bigint: true })
      if (!info.isDirectory()) {
        await unlink(fdPath(directory, name))
        continue
      }
      if (info.dev !== dev) return false
      const child = await open(fdPath(directory, name), directoryFlags)
      try {
        if (!(await deleteTree(child, dev))) return false
      } finally {
        await env.close(child)
      }
      await rmdir(fdPath(directory, name))
    }
    return true
  }

  type Removal = FacilityResult<{ removed: ObjectToken }>

  async function removalTarget(
    request: Parameters<FileSystemFacility<unknown>['remove']>[0],
    parent: FileHandle,
    name: string,
  ): Promise<Readonly<{ stat: FileStats; object: ObjectToken }> | FacilityResult<never>> {
    const { requestId } = request
    const entry = await entryAt(parent, name)
    if (!entry.ok) return failed(requestId, entry.failure, 'notFound')
    const stat = entry.value
    if (stat === undefined) return reject(requestId, 'notFound')
    const object = tokenOf(stat)
    if (object.token !== request.named?.token) return reject(requestId, 'conflict')
    if (request.expectedVersion !== undefined && versionOf(stat) !== request.expectedVersion)
      return reject(requestId, 'conflict')
    return { stat, object }
  }

  async function removeEntry(
    requestId: string,
    target: string,
    object: ObjectToken,
    directory: boolean,
  ): Promise<Removal> {
    try {
      await (directory ? rmdir(target) : unlink(target))
    } catch (error) {
      return failed(requestId, changeFailure(error), 'notFound')
    }
    return { kind: 'done', requestId, value: { removed: object } }
  }

  async function removeSubtree(
    requestId: string,
    target: string,
    object: ObjectToken,
    dev: bigint,
  ): Promise<Removal> {
    let directory: FileHandle
    try {
      directory = await open(target, directoryFlags)
    } catch (error) {
      return failed(requestId, mapped(openCodes, error) ?? 'unknown', 'notFound')
    }
    try {
      if (tokenOf(await directory.stat({ bigint: true })).token !== object.token)
        return reject(requestId, 'conflict')
      const refusal = await verifyTree(directory, dev)
      if (refusal !== undefined) return failed(requestId, refusal, 'notFound')
      if (!(await deleteTree(directory, dev))) return unknown(requestId)
    } catch {
      return unknown(requestId)
    } finally {
      await env.close(directory)
    }
    try {
      await rmdir(target)
    } catch {
      return unknown(requestId)
    }
    return { kind: 'done', requestId, value: { removed: object } }
  }

  async function removeAt(
    request: Parameters<FileSystemFacility<unknown>['remove']>[0],
    place: Place,
    cleared: Cleared,
  ): ReturnType<FileSystemFacility<unknown>['remove']> {
    const { requestId, expected } = request
    const { parent, name } = place
    const found = await removalTarget(request, parent, name)
    if ('kind' in found)
      return expected !== undefined && found.kind === 'rejected' && found.reason === 'conflict'
        ? env.changes.conflictAt(requestId, place)
        : found
    const { stat, object } = found
    if (paths('write').rooted && stat.dev !== (await parent.stat({ bigint: true })).dev)
      return reject(requestId, 'notAuthorized')
    const visit = await openFileDirectory(parent, unboundedVisit('write', request))
    const target = fdPath(parent, name)
    const result = await (expected !== undefined
      ? env.changes.removeChecked(requestId, place, stat, { expected, cleared })
      : stat.isDirectory() && request.recursive
        ? removeSubtree(requestId, target, object, stat.dev)
        : removeEntry(requestId, target, object, stat.isDirectory()))
    return removedWith(result, visit, cleared)
  }

  async function remove(
    request: Parameters<FileSystemFacility<unknown>['remove']>[0],
  ): ReturnType<FileSystemFacility<unknown>['remove']> {
    const { requestId, expected } = request
    if (expected !== undefined && (request.recursive || request.expectedVersion !== undefined))
      return reject(requestId, 'invalidInput')
    const early = await begin('remove', request)
    if (early !== undefined) return early
    const located = await paths('write').locate(request.path)
    if (!located.ok) return failed(requestId, located.failure, 'notFound')
    const { parent, name, isRoot } = located.value
    try {
      if (isRoot) return reject(requestId, 'notAuthorized')
      const place = { parent, name }
      return (
        (await env.guard.alone([place], cleared => removeAt(request, place, cleared))) ??
        reject(requestId, 'unavailable')
      )
    } catch {
      return unknown(requestId)
    } finally {
      await env.close(parent)
    }
  }

  type Endpoints = Readonly<{
    source: Located
    sourceStat: FileStats
    target: Located
    targetStat: FileStats | undefined
    visits: { verifiedDirectories?: string[] }
    release(): Promise<void>
  }>
  type Opened =
    | Readonly<{ kind: 'opened'; endpoints: Endpoints }>
    | Readonly<{ kind: 'refused'; result: FacilityResult<never> }>

  async function openEndpoints(
    request: EndpointRequest,
    operation: 'move' | 'copy',
  ): Promise<Opened> {
    const effects = fileEffects[operation]
    const { requestId } = request
    const held: FileHandle[] = []
    const releaseAll = async () => {
      for (const handle of held.splice(0)) await env.close(handle)
    }
    const refused = async (result: FacilityResult<never>): Promise<Opened> => {
      await releaseAll()
      return { kind: 'refused', result }
    }
    const source = await paths(effects.path).locate(request.path)
    if (!source.ok) return refused(failed(requestId, source.failure, 'notFound'))
    held.push(source.value.parent)
    try {
      const sourceStat = await checkSource(request, source.value)
      if ('kind' in sourceStat) return await refused(sourceStat)
      const target = await paths(effects.target).locate(request.target.path)
      if (!target.ok) return await refused(failed(requestId, target.failure, 'notFound'))
      held.push(target.value.parent)
      const checked = await checkTarget(request, target.value)
      if ('kind' in checked) return await refused(checked)
      return {
        kind: 'opened',
        endpoints: {
          source: source.value,
          sourceStat,
          target: target.value,
          targetStat: checked.stat,
          visits: await openDirectories(
            [
              ...(!paths(effects.path).rooted ? [source.value.parent] : []),
              ...(!paths(effects.target).rooted ? [target.value.parent] : []),
            ],
            request.observeDirectory,
          ),
          release: releaseAll,
        },
      }
    } catch {
      return refused(unknown(requestId))
    }
  }

  async function move(
    request: Parameters<FileSystemFacility<unknown>['move']>[0],
  ): ReturnType<FileSystemFacility<unknown>['move']> {
    const { requestId } = request
    const early = await begin('move', request)
    if (early !== undefined) return early
    const opened = await openEndpoints(request, 'move')
    if (opened.kind === 'refused') return opened.result
    try {
      const { endpoints } = opened
      return await aloneBetween(env.guard, request, endpoints, () =>
        moveBetween(request, endpoints),
      )
    } catch {
      return unknown(requestId)
    } finally {
      await opened.endpoints.release()
    }
  }

  async function moveBetween(
    request: EndpointRequest,
    { source, target, sourceStat, visits }: Endpoints,
  ): ReturnType<FileSystemFacility<unknown>['move']> {
    const { requestId } = request
    const isRename = request.replace || sourceStat.isDirectory()
    const refusal = await giveName(requestId, { source, target }, isRename)
    if (refusal !== undefined) return refusal
    const identity = await identityAt(target.parent, target.name)
    if (identity === undefined) return unknown(requestId)
    return {
      kind: 'done',
      requestId,
      ...visits,
      value: { source: tokenOf(sourceStat), target: identity },
    }
  }

  async function copy(
    request: Parameters<FileSystemFacility<unknown>['copy']>[0],
  ): ReturnType<FileSystemFacility<unknown>['copy']> {
    const early = await begin('copy', request)
    if (early !== undefined) return early
    const opened = await openEndpoints(request, 'copy')
    if (opened.kind === 'refused') return opened.result
    try {
      const { endpoints } = opened
      const result = await aloneBetween(env.guard, request, endpoints, async uncleared =>
        uncleared === undefined
          ? copyBetween(request, endpoints)
          : refusedFor(request.requestId, uncleared),
      )
      return result.kind === 'done' ? { ...result, ...endpoints.visits } : result
    } catch {
      return unknown(request.requestId)
    } finally {
      await opened.endpoints.release()
    }
  }

  async function copyBetween(
    request: Parameters<FileSystemFacility<unknown>['copy']>[0],
    { source, target, sourceStat, targetStat }: Endpoints,
  ): ReturnType<FileSystemFacility<unknown>['copy']> {
    const { requestId } = request
    if (!sourceStat.isFile()) return reject(requestId, 'unsupported')
    if (targetStat !== undefined && (!targetStat.isFile() || targetStat.nlink > 1n))
      return reject(requestId, 'unsupported')
    let input: FileHandle
    try {
      input = await open(
        fdPath(source.parent, source.name),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      )
    } catch (error) {
      return failed(requestId, mapped(openCodes, error) ?? 'unknown', 'notFound')
    }
    try {
      return await copyFrom(request, input, sourceStat, target)
    } catch {
      return unknown(requestId)
    } finally {
      await env.close(input)
    }
  }

  async function copyFrom(
    request: Parameters<FileSystemFacility<unknown>['copy']>[0],
    input: FileHandle,
    sourceStat: FileStats,
    target: Located,
  ): ReturnType<FileSystemFacility<unknown>['copy']> {
    const { requestId } = request
    const stat = await input.stat({ bigint: true })
    if (!stat.isFile() || tokenOf(stat).token !== tokenOf(sourceStat).token)
      return reject(requestId, 'conflict')
    if (paths('read').rooted && stat.nlink > 1n) return reject(requestId, 'notAuthorized')
    const mode = Number(stat.mode & 0o777n)
    const result =
      request.replace || (await canLink(target.parent))
        ? await copyStaged(request, input, target, mode)
        : await copyNew(requestId, input, target, mode)
    if (result !== undefined) return result
    const identity = await identityAt(target.parent, target.name)
    if (identity === undefined) return unknown(requestId)
    return { kind: 'done', requestId, value: { source: tokenOf(sourceStat), target: identity } }
  }

  async function copyNew(
    requestId: string,
    input: FileHandle,
    target: Located,
    mode: number,
  ): Promise<FacilityResult<never> | undefined> {
    let output: FileHandle
    try {
      output = await open(fdPath(target.parent, target.name), createFlags, mode)
    } catch (error) {
      return failed(requestId, changeFailure(error), 'notFound')
    }
    try {
      await pump(input, output)
      return undefined
    } catch {
      return unknown(requestId)
    } finally {
      await env.close(output)
    }
  }

  async function copyStaged(
    { requestId, replace }: Parameters<FileSystemFacility<unknown>['copy']>[0],
    input: FileHandle,
    target: Located,
    mode: number,
  ): Promise<FacilityResult<never> | undefined> {
    const path = fdPath(target.parent, sideNames(target.name).staged)
    let output: FileHandle
    try {
      output = await open(path, createFlags, mode)
    } catch (error) {
      return failed(requestId, changeFailure(error), 'notFound')
    }
    const staged = await output.stat({ bigint: true })
    try {
      await pump(input, output)
      await output.sync()
      await (replace ? renameInPlace(target, staged) : linkInPlace(target, staged))
      return undefined
    } catch (error) {
      return failed(requestId, changeFailure(error), 'notFound')
    } finally {
      await env.close(output)
      await unlinkOwn(path, staged).catch(() => undefined)
    }
  }

  return Object.freeze({ list, search, mkdir: mkdirRequest, remove, move, copy })
}
