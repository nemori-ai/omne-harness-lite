import { randomUUID } from 'node:crypto'
import type { FileHandle } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { TenantId } from '@omne-harness/legal-identity'
import { excludedRoots, scopeRoots } from '@omne-harness/execution-environment-contract'
import type {
  FileEffect,
  FileRoots,
  FilesScope,
  FileSystemFacility,
  HandleGeneration,
  ObjectToken,
} from '@omne-harness/execution-environment-contract'
import type { SwapStep } from './content-swap/file-swap.ts'
import type { HostFileDiagnostic } from './host-file-batch.ts'
import type { FileLookup } from './host-file-lookup.ts'
import { hostFilesLimits, type HostFilesLimits } from './host-file-tree.ts'
import { createHostFileFacade } from './host-file-visits.ts'
import { isHostPath, reject, unknown, type CloseHandle } from './host-paths.ts'
import { hostPlatform } from './host-platform.ts'
import { tenantDirectory } from './tenant-directory.ts'

export type { HostFilesLimits } from './host-file-tree.ts'
export type { HostFileDiagnostic } from './host-file-batch.ts'

export const hostObjectToken = (path: string): Promise<ObjectToken> =>
  hostPlatform().files.objectToken(path)

export const createHostFileLookup = (root: string, expected?: string): FileLookup =>
  hostPlatform().files.lookup(root, expected)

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
  /** Without a tenant there is no share of what is set aside to put anything in. */
  facilityFor(owner: string, tenant?: TenantId): FileSystemFacility<unknown>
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

/** Where changes set aside what another program wrote, and how much and how long it is kept there. */
export type HostSetAside = Readonly<{
  tenant: TenantId
  stateDirectory: string
  retainedBytes?: number | undefined
  keepMs?: number | undefined
  diagnose?: (diagnostic: HostFileDiagnostic) => void
}>

export const setAsideLimits = ({
  retainedBytes,
  keepMs,
}: Partial<Pick<HostSetAside, 'retainedBytes' | 'keepMs'>>): Partial<HostFilesLimits> => ({
  ...(retainedBytes !== undefined && { overwrittenRetainedBytes: retainedBytes }),
  ...(keepMs !== undefined && { overwrittenKeepMs: keepMs }),
})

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
          setAsideLimits(setAside),
        )
  return engine.facilityFor('host-files', setAside?.tenant)
}

function absolutePath(name: string, value: string | undefined): void {
  if (value !== undefined && (!isAbsolute(value) || value.includes('\0')))
    throw new TypeError(`${name} must be an absolute path`)
}

function frozenScope(scope: FilesScope = {}): FilesScope {
  const side = (roots: FileRoots | undefined) =>
    roots === undefined || typeof roots === 'string' ? roots : Object.freeze([...roots])
  const read = side(scope.read)
  const write = side(scope.write)
  const except = (effect: FileEffect) =>
    Object.freeze(excludedRoots(scope, effect).map(each => Object.freeze({ ...each })))
  return Object.freeze({
    ...(read === undefined ? {} : { read }),
    ...(write === undefined ? {} : { write }),
    ...(scope.except === undefined
      ? {}
      : { except: Object.freeze({ read: except('read'), write: except('write') }) }),
  })
}

/** The roots of a scope, checked; the one root a caller verified before is held to that identity. */
function checkedScope(options: HostFilesEngineOptions) {
  const scope = frozenScope(options.scope)
  const reads = scopeRoots(scope, 'read')
  const verified = reads?.length === 1 ? reads[0] : undefined
  if (options.expectedReadRoot !== undefined && verified === undefined)
    throw new TypeError('a verified read root needs its absolute path')
  for (const effect of ['read', 'write'] as const) {
    for (const root of scopeRoots(scope, effect) ?? []) absolutePath(`scope.${effect}`, root)
    for (const { root } of excludedRoots(scope, effect))
      absolutePath(`scope.except.${effect}`, root)
  }
  absolutePath('stateDirectory', options.stateDirectory)
  const expectedRoot = (root: string) => (root === verified ? options.expectedReadRoot : undefined)
  return { scope, expectedRoot }
}

export function createHostFilesEngine(
  options: HostFilesEngineOptions = {},
  limits?: Partial<HostFilesLimits>,
): HostFilesEngine {
  const { scope, expectedRoot } = checkedScope(options)
  const { stateDirectory, diagnose, onStep, now } = options
  const platform = hostPlatform()
  const bounds = { scope, pathStyle: platform.pathStyle, objectOf: hostObjectToken }
  const filesOf = platform.files.engine({
    ...bounds,
    expectedRoot,
    stateDirectory,
    limits: hostFilesLimits(limits),
    generation: randomUUID(),
    running: new Set(),
    diagnose,
    onStep,
    now,
  })
  const sealed = new Set<string>()

  const handles = new Map<string, { readonly owner: string; live: FileHandle | undefined }>()

  /** `isLeft`: given up with the change it was opened for, it closes when the disk answers, and nobody waits for that. */
  const pendingClose = new Map<Parameters<CloseHandle>[0], { owner: string; isLeft: boolean }>()
  let nextGeneration = 1

  const openCount = (owner: string): number => {
    let count = 0
    for (const entry of handles.values()) if (entry.owner === owner && entry.live) count++
    for (const each of pendingClose.values()) if (each.owner === owner) count++
    return count
  }

  const closePending = async (owner: string): Promise<void> => {
    for (const [handle, holder] of pendingClose) {
      if (holder.owner !== owner || holder.isLeft) continue
      try {
        await handle.close()
        pendingClose.delete(handle)
      } catch {}
    }
  }

  const closeOwned = async (owner: string): Promise<number> => {
    await closePending(owner)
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

  const facilityFor = (owner: string, tenant?: TenantId): FileSystemFacility<unknown> => {
    const issue = (object: ObjectToken): HandleGeneration => {
      const handle = { object, generation: String(nextGeneration++) }
      handles.set(issuedKey(handle), { owner, live: undefined })
      return handle
    }

    const closeOrTrack: CloseHandle = async handle => {
      const isLeft = handle.isLeft?.() === true
      if (isLeft) pendingClose.set(handle, { owner, isLeft })
      const closing = handle.close().then(
        () => void pendingClose.delete(handle),
        () => void pendingClose.set(handle, { owner, isLeft: false }),
      )
      if (!isLeft) await closing
    }

    const closeIssued = async (opened: FileHandle, issued: HandleGeneration): Promise<void> => {
      try {
        await opened.close()
      } catch {
        handles.set(issuedKey(issued), { owner, live: opened })
      }
    }

    const drainPendingClose = () => closePending(owner)

    const files = filesOf({
      share: tenant && tenantDirectory(tenant),
      issue,
      closeIssued,
      close: closeOrTrack,
      drain: drainPendingClose,
      sealed: () => sealed.has(owner),
    })

    const close: FileSystemFacility<unknown>['close'] = async request => {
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
      const refusal = await files.closeRefusal(requestId, path)
      if (refusal !== undefined) return refusal
      if (handleObject.token !== namedToken) return unknown(requestId)

      const key = issuedKey(returnedHandle)
      const entry = handles.get(key)
      if (entry === undefined || entry.owner !== owner) return unknown(requestId)
      const live = entry.live
      if (live === undefined) return { kind: 'done', requestId, value: { handle: returnedHandle } }

      try {
        await live.close()
        entry.live = undefined
        return { kind: 'done', requestId, value: { handle: returnedHandle } }
      } catch {
        return unknown(requestId)
      }
    }

    const facility = createHostFileFacade({ ...files, close }, bounds, () => sealed.has(owner))

    internalState.set(facility, {
      pendingCloseCount: () =>
        [...pendingClose.values()].filter(holder => holder.owner === owner).length,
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
