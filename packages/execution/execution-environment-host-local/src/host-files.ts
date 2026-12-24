import { observeLinuxBasicFiles } from './open-file-directory.ts'
import { createHostFileFacade } from './host-file-visits.ts'
import { createFileChanges, type FileChanges } from './content-swap/file-changes.ts'
import type { SwapStep } from './content-swap/file-swap.ts'
import { createKeptFiles } from './content-swap/kept-files.ts'
import { createNameGuard } from './content-swap/name-guard.ts'
import { onVersionsOnly, refuseContentChecks } from './content-swap/refusals.ts'
import { isByteCount, readRange } from './file-range.ts'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { scopeRoots } from '@omne-harness/execution-environment-contract'
import type {
  EnvironmentBinding,
  FacilityResult,
  FileEffect,
  FileIdentity,
  FileRoots,
  FilesScope,
  FileSystemFacility,
  FileVersion,
  HandleGeneration,
  ObjectToken,
} from '@omne-harness/execution-environment-contract'
import { createHostFileBatch, type HostFileDiagnostic } from './host-file-batch.ts'
import { createWindowsBatch } from './windows-files/batch.ts'
import { createHostFileTree, hostFilesLimits, type HostFilesLimits } from './host-file-tree.ts'
import {
  createWindowsFiles,
  createWindowsRootIdentity,
  windowsObjectInfo,
} from './windows-files/facility.ts'
import { windowsSegmentsBelow } from './root-segments.ts'
import { createMacosFiles } from './macos-files/facility.ts'
import { createMacosBatch } from './macos-files/batch.ts'
import {
  createMacosPaths,
  createMacosRootIdentity,
  type MacosRootIdentity,
} from './macos-files/paths.ts'
import {
  pickFences,
  scopeFences,
  type FenceSide,
  type RootAt,
  type ScopeFences,
} from './scope-fences.ts'
import { macosFilesPrerequisite } from './macos-files/prerequisite.ts'
import { lacking } from './macos-files/unavailable.ts'
import {
  createCodes,
  createHostPathsCore,
  openCodes,
  fail,
  failed,
  fdPath,
  gate,
  isHostPath,
  errorCode,
  mapped,
  pathWithoutTrailingSlash,
  reject,
  tokenOf,
  unknown,
  versionOf,
  type FileStats,
  type CloseHandle,
  type HostPaths,
  type HostPathsCore,
  type Located,
  type ScopedPaths,
} from './host-paths.ts'

export type { HostFilesLimits } from './host-file-tree.ts'
export type { HostFileDiagnostic } from './host-file-batch.ts'

export async function hostObjectToken(path: string): Promise<ObjectToken> {
  if (process.platform === 'win32') {
    const found = await windowsObjectInfo(path)
    if (!found.ok) throw new Error(`no host object token for the path: ${found.failure}`)
    return { token: found.value.token }
  }
  const stat = await lstat(path, { bigint: true })
  return { token: `${stat.dev}:${stat.ino}` }
}

const noFollow: number | undefined = constants.O_NOFOLLOW

async function finalEntryIsOpened(
  path: string,
  opened: FileStats,
): Promise<'opened' | 'unresolved' | 'unsupported' | 'conflict'> {
  const last = path.split(/[\\/]/u).findLast(segment => segment !== '')
  if (last === '.' || last === '..') return opened.isDirectory() ? 'opened' : 'unresolved'
  const entry = await lstat(path, { bigint: true })
  if (entry.isSymbolicLink()) return 'unsupported'
  return entry.dev === opened.dev && entry.ino === opened.ino ? 'opened' : 'conflict'
}

async function refusalAfterOpen(
  requestId: string,
  path: string,
  opened: FileStats,
): Promise<
  { readonly kind: 'unresolved'; readonly requestId: string } | FacilityResult<never> | undefined
> {
  if (noFollow !== undefined) return undefined
  const final = await finalEntryIsOpened(path, opened)
  if (final === 'opened') return undefined
  return final === 'unresolved' ? { kind: 'unresolved', requestId } : reject(requestId, final)
}

type FileUse = 'look' | 'read' | 'replace' | 'enter'

const effectOf = (use: FileUse): FileEffect => (use === 'look' || use === 'read' ? 'read' : 'write')

type OpenedNamed = Readonly<{
  kind: 'handle'
  handle: FileHandle
  object: ObjectToken
  stat: FileStats
}>

type Refusal = { readonly kind: 'unresolved'; readonly requestId: string } | FacilityResult<never>

function openFailure(requestId: string, error: unknown): FacilityResult<never> {
  return failed(requestId, mapped(openCodes, error) ?? 'unknown', 'unresolved')
}

function issuedKey(handle: HandleGeneration): string {
  return `${handle.object.token}\0${handle.generation}`
}

const internalState = new WeakMap<
  FileSystemFacility<unknown>,
  { readonly pendingCloseCount: () => number }
>()

export function __unsafeHostFilesState(files: FileSystemFacility<unknown>): {
  readonly pendingCloseCount: number
} {
  const state = internalState.get(files)
  return { pendingCloseCount: state?.pendingCloseCount() ?? 0 }
}

export type HostFilesEngine = Readonly<{
  facilityFor(owner: string): FileSystemFacility<unknown>
  closeOwned(owner: string): Promise<number>
  openCount(owner: string): number
  readonly scope: FilesScope
  seal(owner: string): void
}>

export type HostFilesEngineOptions = Readonly<{
  scope?: FilesScope
  expectedReadRoot?: string | undefined
  stateDirectory?: string
  diagnose?: ((diagnostic: HostFileDiagnostic) => void) | undefined
  onStep?: (step: SwapStep) => Promise<void>
  now?: () => number
}>

const onLinux = process.platform === 'linux'

/** Where changes set aside what another program wrote, and how much and how long it is kept there. */
export type HostSetAside = Readonly<{
  stateDirectory: string
  retainedBytes: number
  keepMs: number
  diagnose?: (diagnostic: HostFileDiagnostic) => void
}>

/** Without a place to set things aside, no change is made on the condition of the content. */
export function createHostFiles(
  scope: FilesScope = {},
  expectedReadRoot?: string,
  setAside?: HostSetAside,
): FileSystemFacility<unknown> {
  const engine =
    setAside === undefined
      ? createHostFilesEngine({ scope, expectedReadRoot })
      : createHostFilesEngine(
          {
            scope,
            expectedReadRoot,
            stateDirectory: setAside.stateDirectory,
            diagnose: setAside.diagnose,
          },
          {
            overwrittenRetainedBytes: setAside.retainedBytes,
            overwrittenKeepMs: setAside.keepMs,
          },
        )
  return engine.facilityFor('host-files')
}

function absolutePath(name: string, value: string | undefined): void {
  if (value !== undefined && (!isAbsolute(value) || value.includes('\0')))
    throw new TypeError(`${name} must be an absolute path`)
}

type RootRecord = Readonly<{
  root: string
  core: HostPathsCore
  windows: () => Promise<string | undefined>
  macos: MacosRootIdentity
}>

type CloseCheck = Readonly<{
  paths: ScopedPaths
  fences: ScopeFences<RootRecord>
  macosRoots: Readonly<Record<FileEffect, RootAt<MacosRootIdentity> | undefined>>
  macosPrerequisite(): Promise<boolean>
  diagnose: ((diagnostic: HostFileDiagnostic) => void) | undefined
}>

type Below = (
  check: CloseCheck,
  requestId: string,
  path: string,
  effect: FileEffect,
) => Promise<FacilityResult<never> | undefined>

const macosBelow: Below = async (check, requestId, path, effect) => {
  const located = await createMacosPaths(check.macosRoots[effect])(path)
  if (!located.ok && located.failure === 'unavailable')
    return lacking(check.diagnose, 'root', 'close', requestId)
  if (!located.ok) return failed(requestId, located.failure, 'unresolved')
  return (await check.macosPrerequisite())
    ? undefined
    : lacking(check.diagnose, 'prerequisite', 'close', requestId)
}

const windowsBelow: Below = async (check, requestId, path, effect) => {
  const found = check.fences[effect]?.at(path)
  return found === undefined || (await windowsSegmentsBelow(found.root, path)) === undefined
    ? reject(requestId, 'notAuthorized')
    : undefined
}

const descriptorBelow: Below = (check, requestId, path, effect) =>
  gate(check.paths, requestId, [{ path, effect }])

/** A handle is closed below any root of the scope: it was issued by a read or a write. */
function createCloseCheck(check: CloseCheck) {
  const platform =
    process.platform === 'darwin'
      ? macosBelow
      : process.platform === 'win32'
        ? windowsBelow
        : descriptorBelow
  const below = (requestId: string, path: string, effect: FileEffect) =>
    check.fences[effect] === undefined ? undefined : platform(check, requestId, path, effect)
  return async (requestId: string, path: string): Promise<FacilityResult<never> | undefined> => {
    const refusal = await below(requestId, path, 'read')
    return refusal === undefined || (await below(requestId, path, 'write')) === undefined
      ? undefined
      : refusal
  }
}

/** The paths of a side of several roots: each path goes to the bound core of the root it lies below. */
function fencedPaths(
  side: FenceSide<RootRecord>,
  bound: (core: HostPathsCore) => HostPaths,
  unrooted: HostPaths,
): HostPaths {
  const at = (path: string) => {
    const found = side.at(path)
    return found === undefined ? undefined : bound(found.core)
  }
  const outside = fail('notAuthorized')
  return Object.freeze({
    rooted: true,
    async available() {
      const roots = await Promise.all(side.all.map(found => bound(found.core).available()))
      return (await unrooted.available()) && roots.every(Boolean)
    },
    async checkPath(path) {
      const found = at(path)
      return found === undefined ? 'notAuthorized' : found.checkPath(path)
    },
    openDirectory: async (path, role) => at(path)?.openDirectory(path, role) ?? outside,
    locate: async path => at(path)?.locate(path) ?? outside,
    nearestAncestor: async path => at(path)?.nearestAncestor(path) ?? outside,
  })
}

/** The paths of each effect for one owner; each root's core is bound once, whichever sides name it. */
function bindScoped(
  fences: ScopeFences<RootRecord>,
  unrootedCore: HostPathsCore,
  close: CloseHandle,
): ScopedPaths {
  const bindings = new Map<HostPathsCore, HostPaths>()
  const bound = (core: HostPathsCore): HostPaths => {
    const known = bindings.get(core)
    if (known !== undefined) return known
    const fresh = core.bind(close)
    bindings.set(core, fresh)
    return fresh
  }
  const unrooted = bound(unrootedCore)
  const side = (found: FenceSide<RootRecord> | undefined) => {
    if (found === undefined) return unrooted
    const [sole, ...others] = found.all
    return sole !== undefined && others.length === 0
      ? bound(sole.core)
      : fencedPaths(found, bound, unrooted)
  }
  const read = side(fences.read)
  const write = side(fences.write)
  return effect => (effect === 'read' ? read : write)
}

function frozenScope(scope: FilesScope = {}): FilesScope {
  const side = (roots: FileRoots | undefined) =>
    roots === undefined || typeof roots === 'string' ? roots : Object.freeze([...roots])
  const read = side(scope.read)
  const write = side(scope.write)
  return Object.freeze({
    ...(read === undefined ? {} : { read }),
    ...(write === undefined ? {} : { write }),
  })
}

/** The roots of a scope, checked and recorded once each: its path core and each platform's identity. */
function scopedRoots(options: HostFilesEngineOptions) {
  const scope = frozenScope(options.scope)
  const reads = scopeRoots(scope, 'read')
  const verified = reads?.length === 1 ? reads[0] : undefined
  if (options.expectedReadRoot !== undefined && verified === undefined)
    throw new TypeError('a verified read root needs its absolute path')
  for (const effect of ['read', 'write'] as const)
    for (const root of scopeRoots(scope, effect) ?? []) absolutePath(`scope.${effect}`, root)
  absolutePath('stateDirectory', options.stateDirectory)
  const expected = (root: string) => (root === verified ? options.expectedReadRoot : undefined)
  // Lazy: a root is opened only when an operation below it first asks for it.
  const fences = scopeFences(scope, (root): RootRecord => ({
    root,
    core: createHostPathsCore({
      root,
      expectedRoot: expected(root),
      probeDirectory: options.stateDirectory,
    }),
    windows: createWindowsRootIdentity(root, expected(root)),
    macos: createMacosRootIdentity(root, expected(root)),
  }))
  const unrooted = createHostPathsCore({ probeDirectory: options.stateDirectory })
  return { scope, fences, unrooted, macosRoots: pickFences(fences, found => found.macos) }
}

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

function namedRefusal(
  requestId: string,
  path: string,
  namedToken: string,
  bindingKind: EnvironmentBinding['kind'],
): FacilityResult<never> | undefined {
  if (bindingKind !== 'host_machine') return reject(requestId, 'unsupported')
  if (!isHostPath(path)) return reject(requestId, 'invalidInput')
  return namedToken === '' ? reject(requestId, 'notAuthorized') : undefined
}

async function writeAll(handle: FileHandle, bytes: Uint8Array): Promise<boolean> {
  let offset = 0
  while (offset < bytes.byteLength) {
    const { bytesWritten } = await handle.write(bytes, offset)
    if (bytesWritten <= 0) return false
    offset += bytesWritten
  }
  return true
}

export function createHostFilesEngine(
  options: HostFilesEngineOptions = {},
  limits?: Partial<HostFilesLimits>,
): HostFilesEngine {
  const { scope, fences, unrooted, macosRoots } = scopedRoots(options)
  const bounds = { limits: hostFilesLimits(limits), scope }
  const macosPrerequisite = macosFilesPrerequisite(options.stateDirectory)
  const { diagnose } = options
  const kept =
    options.stateDirectory === undefined
      ? undefined
      : createKeptFiles(join(options.stateDirectory, 'overwritten'), bounds.limits, options.now)
  const generation = randomUUID()
  const running = new Set<string>()
  const sealed = new Set<string>()

  const handles = new Map<string, { readonly owner: string; live: FileHandle | undefined }>()

  const pendingClose = new Map<FileHandle, string>()
  let nextGeneration = 1

  const openCount = (owner: string): number => {
    let count = 0
    for (const entry of handles.values()) if (entry.owner === owner && entry.live) count++
    for (const holder of pendingClose.values()) if (holder === owner) count++
    return count
  }

  const closeOwned = async (owner: string): Promise<number> => {
    for (const [handle, holder] of pendingClose) {
      if (holder !== owner) continue
      try {
        await handle.close()
        pendingClose.delete(handle)
      } catch {}
    }
    for (const entry of handles.values()) {
      const live = entry.live
      if (entry.owner !== owner || live === undefined) continue
      try {
        await live.close()
        entry.live = undefined
      } catch {}
    }
    return openCount(owner)
  }

  const facilityFor = (owner: string): FileSystemFacility<unknown> => {
    const issue = (object: ObjectToken): HandleGeneration => {
      const handle = { object, generation: String(nextGeneration++) }
      handles.set(issuedKey(handle), { owner, live: undefined })
      return handle
    }

    const closeOrTrack = async (handle: FileHandle): Promise<void> => {
      try {
        await handle.close()
      } catch {
        pendingClose.set(handle, owner)
      }
    }

    const closeIssued = async (opened: FileHandle, issued: HandleGeneration): Promise<void> => {
      try {
        await opened.close()
      } catch {
        handles.set(issuedKey(issued), { owner, live: opened })
      }
    }

    const drainPendingClose = async (): Promise<void> => {
      for (const [handle, holder] of pendingClose) {
        if (holder !== owner) continue
        try {
          await handle.close()
          pendingClose.delete(handle)
        } catch {}
      }
    }

    const paths = bindScoped(fences, unrooted, closeOrTrack)
    const closeCheck = createCloseCheck({ paths, fences, macosRoots, macosPrerequisite, diagnose })
    const guard = createNameGuard({
      kept,
      waitMs: bounds.limits.writeWaitMs,
      close: closeOrTrack,
      onSetAside: ({ path, kept: { id } }) => {
        try {
          diagnose?.({ kind: 'leftoverSetAside', path, kept: id })
        } catch {}
      },
    })
    const changes: FileChanges = createFileChanges({
      paths,
      scope,
      guard,
      onStep: options.onStep,
      kept,
      close: closeOrTrack,
      openTarget: ({ requestId, path, named, binding }) =>
        openNamed(requestId, path, named?.token ?? '', binding.kind, constants.O_RDWR, 'replace'),
      identityOf: stat => {
        const object = tokenOf(stat)
        return { object, handle: issue(object), version: versionOf(stat) }
      },
    })
    const tree = createHostFileTree({
      paths,
      ...bounds,
      guard,
      changes,
      close: closeOrTrack,
      issue,
      drain: drainPendingClose,
    })
    const batch = createHostFileBatch({
      paths,
      guard,
      changes,
      stateDirectory: options.stateDirectory,
      generation,
      running,
      sealed: () => sealed.has(owner),
      close: closeOrTrack,
      drain: drainPendingClose,
      diagnose: options.diagnose,
    })

    async function openLastSegment(
      requestId: string,
      located: Located,
      flags: number,
    ): Promise<FileHandle | FacilityResult<never>> {
      let opened: FileHandle
      try {
        opened = await open(fdPath(located.parent, located.name), flags | constants.O_NOFOLLOW)
      } catch (error) {
        return openFailure(requestId, error)
      }
      try {
        const own = await opened.stat({ bigint: true })
        const parent = await located.parent.stat({ bigint: true })
        if (own.dev === parent.dev) return opened
      } catch {
        await closeOrTrack(opened)
        return unknown(requestId)
      }
      await closeOrTrack(opened)
      return reject(requestId, 'notAuthorized')
    }

    async function openBelowRoot(
      requestId: string,
      opening: string,
      flags: number,
      effect: FileEffect,
    ): Promise<FileHandle | FacilityResult<never>> {
      const located = await paths(effect).locate(opening)
      if (!located.ok) return failed(requestId, located.failure, 'unresolved')
      try {
        return await openLastSegment(requestId, located.value, flags)
      } finally {
        await closeOrTrack(located.value.parent)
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
      return use === 'replace' || !onLinux || changes.isShared(path, handle)
    }

    async function checkOpened(
      requestId: string,
      handle: FileHandle,
      path: string,
      namedToken: string,
      use: FileUse,
    ): Promise<OpenedNamed | Refusal> {
      const stat = await handle.stat({ bigint: true })
      const object = tokenOf(stat)
      const refused = await refusalAfterOpen(requestId, pathWithoutTrailingSlash(path), stat)
      if (refused !== undefined) return refused
      if (slashOnNonDirectory(path, stat)) return { kind: 'unresolved', requestId }
      if (object.token !== namedToken) return reject(requestId, 'conflict')
      if (await sharedBelowRoot(use, path, handle, stat)) return reject(requestId, 'notAuthorized')
      return { kind: 'handle', handle, object, stat }
    }

    async function openNamed(
      requestId: string,
      path: string,
      namedToken: string,
      bindingKind: EnvironmentBinding['kind'],
      flags: number,
      use: FileUse,
    ): Promise<OpenedNamed | FacilityResult<never>> {
      const early = namedRefusal(requestId, path, namedToken, bindingKind)
      if (early !== undefined) return early
      const handle = await openPath(requestId, path, flags, effectOf(use))
      if ('kind' in handle) return handle
      let checked: OpenedNamed | Refusal
      try {
        checked = await checkOpened(requestId, handle, path, namedToken, use)
      } catch {
        checked = unknown(requestId)
      }
      if (checked.kind !== 'handle') await closeOrTrack(handle)
      return checked
    }

    async function replace(
      requestId: string,
      path: string,
      namedToken: string,
      bindingKind: EnvironmentBinding['kind'],
      bytes: Uint8Array,
      expectedVersion: FileVersion | undefined,
    ): Promise<FacilityResult<FileIdentity>> {
      const opened = await openNamed(
        requestId,
        path,
        namedToken,
        bindingKind,
        constants.O_RDWR,
        'replace',
      )
      if (opened.kind !== 'handle') return opened

      if (expectedVersion !== undefined && versionOf(opened.stat) !== expectedVersion) {
        await closeOrTrack(opened.handle)
        return reject(requestId, 'conflict')
      }
      try {
        await opened.handle.truncate(0)
        if (!(await writeAll(opened.handle, bytes))) {
          await closeOrTrack(opened.handle)
          return unknown(requestId)
        }
        const version = versionOf(await opened.handle.stat({ bigint: true }))
        const handle = issue(opened.object)
        await closeIssued(opened.handle, handle)
        return { kind: 'done', requestId, value: { object: opened.object, handle, version } }
      } catch {
        await closeOrTrack(opened.handle)
        return unknown(requestId)
      }
    }

    async function finishCreate(
      requestId: string,
      created: FileHandle,
      bytes: Uint8Array,
      parentStillNamed: () => Promise<boolean>,
    ): Promise<FacilityResult<FileIdentity>> {
      try {
        if (!(await parentStillNamed())) {
          await closeOrTrack(created)
          return unknown(requestId)
        }
        if (!(await writeAll(created, bytes))) {
          await closeOrTrack(created)
          return unknown(requestId)
        }
        const stat = await created.stat({ bigint: true })
        const object = tokenOf(stat)
        const handle = issue(object)
        await closeIssued(created, handle)
        return { kind: 'done', requestId, value: { object, handle, version: versionOf(stat) } }
      } catch {
        await closeOrTrack(created)
        return unknown(requestId)
      }
    }

    async function createBelowRoot(
      requestId: string,
      path: string,
      namedToken: string,
      bytes: Uint8Array,
    ): Promise<FacilityResult<FileIdentity>> {
      const refusal = await gate(paths, requestId, [{ path, effect: 'write' }])
      if (refusal !== undefined) return refusal
      const located = await paths('write').locate(path)
      if (!located.ok) return failed(requestId, located.failure, 'notFound')
      const { parent, name, isRoot } = located.value
      let created: FileHandle
      try {
        if (isRoot) return reject(requestId, 'conflict')
        if (tokenOf(await parent.stat({ bigint: true })).token !== namedToken)
          return reject(requestId, 'conflict')
        created = await open(
          fdPath(parent, name),
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
          0o666,
        )
      } catch (error) {
        const reason = mapped(createCodes, error)
        return reason ? reject(requestId, reason) : unknown(requestId)
      } finally {
        await closeOrTrack(parent)
      }
      return finishCreate(requestId, created, bytes, async () => true)
    }

    async function create(
      requestId: string,
      path: string,
      namedToken: string,
      bindingKind: EnvironmentBinding['kind'],
      bytes: Uint8Array,
    ): Promise<FacilityResult<FileIdentity>> {
      if (bindingKind !== 'host_machine') return reject(requestId, 'unsupported')
      if (!isHostPath(path)) return reject(requestId, 'invalidInput')
      if (namedToken === '') return reject(requestId, 'notAuthorized')
      if (path.length > 1 && path.endsWith('/')) return reject(requestId, 'invalidInput')

      if (paths('write').rooted) return createBelowRoot(requestId, path, namedToken, bytes)

      const parentPath = dirname(path)
      const parent = await openNamed(
        requestId,
        `${parentPath}/`,
        namedToken,
        bindingKind,
        constants.O_RDONLY | constants.O_DIRECTORY,
        'enter',
      )
      if (parent.kind === 'unresolved') return reject(requestId, 'notFound')
      if (parent.kind !== 'handle') return parent
      await closeOrTrack(parent.handle)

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
        const parentAfter = await hostObjectToken(parentPath).catch(() => undefined)
        return parentAfter?.token === namedToken
      })
    }

    const operations: FileSystemFacility<unknown> = {
      async read(request) {
        const requestId = request.requestId
        const path = request.path
        const namedToken = request.named === null ? '' : request.named.token
        const bindingKind = request.binding.kind
        const offsetBytes = request.offsetBytes
        const limitBytes = request.limitBytes
        await drainPendingClose()
        if (!isByteCount(offsetBytes) || !isByteCount(limitBytes))
          return reject(requestId, 'invalidInput')
        if (onLinux && namedRefusal(requestId, path, namedToken, bindingKind) === undefined)
          await changes.settle(path)
        const opened = await openNamed(
          requestId,
          path,
          namedToken,
          bindingKind,
          constants.O_RDONLY,
          'read',
        )
        if (opened.kind !== 'handle') return opened

        try {
          if (opened.stat.isDirectory()) {
            await closeOrTrack(opened.handle)
            return reject(requestId, 'unsupported')
          }
          const start = offsetBytes ?? 0
          const { bytes, eof } = await readRange(opened.handle, start, limitBytes)
          const handle = issue(opened.object)
          await closeIssued(opened.handle, handle)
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
          await closeOrTrack(opened.handle)
          if (errorCode(error) === 'EISDIR') return reject(requestId, 'unsupported')
          return unknown(requestId)
        }
      },

      async stat(request) {
        const requestId = request.requestId
        const path = request.path
        const namedToken = request.named === null ? '' : request.named.token
        const bindingKind = request.binding.kind
        await drainPendingClose()
        const opened = await openNamed(
          requestId,
          path,
          namedToken,
          bindingKind,
          constants.O_RDONLY,
          'look',
        )
        if (opened.kind !== 'handle') return opened

        const contentChecked =
          request.contentChecked && onLinux
            ? { contentChecked: await changes.offered(opened.handle) }
            : {}
        const handle = issue(opened.object)
        await closeIssued(opened.handle, handle)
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
        const requestId = request.requestId
        const path = request.path
        const namedToken = request.named === null ? '' : request.named.token
        const bindingKind = request.binding.kind
        const bytes = Uint8Array.from(request.bytes)
        const { mode, expectedVersion } = request
        const taken = { ...request, named: { token: namedToken }, bytes }
        await drainPendingClose()
        if (!conditionsFit(taken)) return reject(requestId, 'invalidInput')
        const plainCreate = () => create(requestId, path, namedToken, bindingKind, bytes)
        if (!onLinux)
          return mode === 'create'
            ? plainCreate()
            : replace(requestId, path, namedToken, bindingKind, bytes, expectedVersion)
        return (
          namedRefusal(requestId, path, namedToken, bindingKind) ??
          changes.write(taken, plainCreate)
        )
      },

      async close(request) {
        const requestId = request.requestId
        const path = request.path
        const named = request.named
        const bindingKind = request.binding.kind
        const handle = request.handle
        const namedToken = named === null ? '' : named.token
        const handleObject = { token: handle.object.token }
        const handleGeneration = handle.generation
        const returnedHandle: HandleGeneration = {
          object: handleObject,
          generation: handleGeneration,
        }
        await drainPendingClose()

        if (bindingKind !== 'host_machine') return reject(requestId, 'unsupported')
        if (!isHostPath(path)) return reject(requestId, 'invalidInput')
        if (named === null) return reject(requestId, 'notAuthorized')
        const refusal = await closeCheck(requestId, path)
        if (refusal !== undefined) return refusal
        if (handleObject.token !== namedToken) return unknown(requestId)

        const key = issuedKey(returnedHandle)
        const entry = handles.get(key)
        if (entry === undefined || entry.owner !== owner) return unknown(requestId)
        const live = entry.live
        if (live === undefined)
          return { kind: 'done', requestId, value: { handle: returnedHandle } }

        try {
          await live.close()
          entry.live = undefined
          return { kind: 'done', requestId, value: { handle: returnedHandle } }
        } catch {
          return unknown(requestId)
        }
      },

      list: tree.list,
      search: tree.search,
      mkdir: tree.mkdir,
      remove: tree.remove,
      move: tree.move,
      copy: tree.copy,
      commitBatch: batch.commitBatch,
      recoverBatch: batch.recoverBatch,
      readKept: changes.readKept,
    }

    if (onLinux) observeLinuxBasicFiles(operations, scope, closeOrTrack)

    if (process.platform === 'win32') {
      const windows = createWindowsFiles({
        roots: pickFences(fences, found => found),
        ...bounds,
        issue,
      })
      operations.read = windows.read
      operations.stat = windows.stat
      operations.list = windows.list
      operations.search = windows.search
      operations.mkdir = windows.mkdir
      operations.remove = windows.remove
      operations.move = windows.move
      operations.write = windows.write
      operations.copy = windows.copy
      const windowsBatch = createWindowsBatch({
        files: windows,
        ...(options.stateDirectory === undefined ? {} : { stateDirectory: options.stateDirectory }),
        generation,
        running,
        sealed: () => sealed.has(owner),
        diagnose: options.diagnose,
      })
      operations.commitBatch = onVersionsOnly(windowsBatch.commitBatch)
      operations.recoverBatch = windowsBatch.recoverBatch
    }

    if (process.platform === 'darwin') {
      const macos = createMacosFiles({
        rootIdentity: macosRoots,
        unbounded: { read: operations.read, stat: operations.stat, write: operations.write },
        ...bounds,
        prerequisite: macosPrerequisite,
        issue,
        diagnose,
      })
      operations.list = macos.list
      operations.search = macos.search
      operations.mkdir = macos.mkdir
      operations.remove = macos.remove
      operations.move = macos.move
      operations.copy = macos.copy
      const macosBatch = createMacosBatch({
        files: macos,
        prerequisite: macosPrerequisite,
        ...(macosRoots.write === undefined ? {} : { rootIdentity: macosRoots.write }),
        ...(options.stateDirectory === undefined ? {} : { stateDirectory: options.stateDirectory }),
        generation,
        running,
        sealed: () => sealed.has(owner),
        diagnose: options.diagnose,
      })
      operations.commitBatch = onVersionsOnly(macosBatch.commitBatch)
      operations.recoverBatch = macosBatch.recoverBatch
      operations.read = macos.read
      operations.stat = macos.stat
      operations.write = macos.write
    }

    if (!onLinux) refuseContentChecks(operations)

    const facility = createHostFileFacade(operations, scope, () => sealed.has(owner))

    internalState.set(facility, {
      pendingCloseCount: () => [...pendingClose.values()].filter(holder => holder === owner).length,
    })
    return facility
  }

  return Object.freeze({
    facilityFor,
    closeOwned,
    openCount,
    scope,
    seal: (owner: string) => {
      sealed.add(owner)
    },
  })
}
