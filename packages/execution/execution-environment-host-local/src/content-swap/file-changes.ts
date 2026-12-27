import type { FileHandle } from 'node:fs/promises'
import type {
  ContentCheckedChanges,
  ExpectedContent,
  FacilityResult,
  FileContentConflict,
  FileIdentity,
  FileKeptRef,
  FileSetAside,
  FileSetAsideFull,
  FileSetAsideRoom,
  FilesScope,
  FileSystemFacility,
  FileUnsettled,
  FileWriteResult,
} from '@omne-harness/execution-environment-contract'
import {
  failed,
  gate,
  reject,
  tokenOf,
  unknown,
  versionOf,
  type CloseHandle,
  type FileStats,
  type ScopedPaths,
} from '../host-paths.ts'
import type { HeldDirectory, HeldSystem, Place } from './held-directory.ts'
import { listKept, readKept } from './kept-reading.ts'
import { createPlaces, isAnythingLeftBeside } from './places.ts'
import {
  createFileSwap,
  type Condition,
  type FileSwap,
  type SwapStep,
  type Unswapped,
} from './file-swap.ts'
import type { KeptFiles } from './kept-files.ts'
import type { NameGuard } from './name-guard.ts'
import type { Cleared, SideClearing, Uncleared } from './side-clearing.ts'
import { unsettledBy } from './turn-work.ts'

type Files = FileSystemFacility<unknown>
export type WriteRequest = Parameters<Files['write']>[0]
type Opened = Readonly<{ kind: 'handle'; handle: FileHandle; stat: FileStats }>

export type FileChangesEnvironment = Readonly<{
  system: HeldSystem
  paths: ScopedPaths
  scope: FilesScope
  guard: NameGuard
  clearing: SideClearing
  onStep: ((step: SwapStep) => Promise<void>) | undefined
  kept: KeptFiles | undefined
  close: CloseHandle
  openTarget(request: WriteRequest): Promise<Opened | FacilityResult<never>>
  identityOf(stat: FileStats): FileIdentity
}>

export type Unmet = 'unsupported' | FileSetAsideRoom

export const isUnmet = (found: Condition | Unmet): found is Unmet =>
  typeof found === 'string' || 'full' in found

export function refusedFor(
  requestId: string,
  why: Unmet | Uncleared,
): FacilityResult<never> | FileSetAsideFull {
  if (why === 'unknown') return unknown(requestId)
  return typeof why === 'string'
    ? reject(requestId, why)
    : { kind: 'rejected', requestId, reason: 'capacity', ...why }
}

export type FileChanges = Readonly<{
  write(
    request: WriteRequest,
    plainCreate: () => ReturnType<Files['write']>,
  ): ReturnType<Files['write']>
  removeChecked(
    requestId: string,
    place: Place,
    stat: FileStats,
    checked: Readonly<{ expected: ExpectedContent; cleared: Cleared }>,
  ): ReturnType<Files['remove']>
  conflictAt(
    requestId: string,
    place: Place,
  ): Promise<FileContentConflict | FacilityResult<never> | FileUnsettled>
  /** What a change on this content needs here, or why there can be none. */
  conditionAt(
    parent: HeldDirectory,
    was: FileStats,
    expected: ExpectedContent,
  ): Promise<Condition | Unmet>
  replaceStaged: FileSwap['replaceStaged']
  settle(path: string): Promise<void>
  /** Whether the open file has a second name while no change is under way that would give it one. */
  isShared(path: string, file: FileHandle): Promise<boolean>
  offered(at: FileHandle): Promise<ContentCheckedChanges>
  listKept: Files['listKept']
  readKept(request: Parameters<Files['readKept']>[0]): ReturnType<Files['readKept']>
}>

const written = (
  requestId: string,
  identity: FileIdentity,
  writeEffect: 'created' | 'replaced',
  aside: FileSetAside,
): FacilityResult<FileWriteResult> => ({
  kind: 'done',
  requestId,
  value: { ...identity, writeEffect, ...aside },
})

export const leftoverOf = ({ leftover: [found] }: Cleared): FileSetAside =>
  found === undefined ? {} : { leftover: found.kept }

const asideOf = ({ kept }: Readonly<{ kept?: FileKeptRef }>, cleared: Cleared): FileSetAside => ({
  ...(kept && { kept }),
  ...leftoverOf(cleared),
})

function answered(
  requestId: string,
  swapped: Unswapped,
): FacilityResult<never> | FileContentConflict | FileUnsettled {
  switch (swapped.kind) {
    case 'conflict':
      return {
        kind: 'rejected',
        requestId,
        reason: 'conflict',
        present: swapped.present,
        ...(swapped.kept && { kept: swapped.kept }),
      }
    case 'refused':
      return reject(requestId, swapped.reason)
    case 'unknown':
      return { ...swapped, requestId }
  }
}

const isBarred = (answer: Awaited<ReturnType<Files['write']>>) =>
  answer.kind === 'rejected' && answer.reason === 'notAuthorized'

async function offeredAt(
  { system, kept }: FileChangesEnvironment,
  at: FileHandle,
): Promise<ContentCheckedChanges> {
  if (kept === undefined) return { kind: 'absent', why: 'nowhereToKeep' }
  const by = await system.swapWayAt(at)
  return by === undefined ? { kind: 'absent', why: 'fileSystem' } : { kind: 'offered', by }
}

async function conditionAt(
  kept: KeptFiles | undefined,
  parent: HeldDirectory,
  was: FileStats,
  expected: ExpectedContent,
): Promise<Condition | Unmet> {
  const by = kept && (await parent.swapWay())
  if (kept === undefined || by === undefined) return 'unsupported'
  return (await kept.refusalFor(was.size)) ?? { expected, kept, by }
}

export function createFileChanges(env: FileChangesEnvironment): FileChanges {
  const { system, paths, guard, kept, close } = env
  const swap = createFileSwap(env)
  const placeAt = createPlaces(paths, system, close)
  async function aloneAt<T, C = never>(
    requestId: string,
    place: Place,
    work: (cleared: Cleared) => Promise<FacilityResult<T> | C>,
  ): Promise<FacilityResult<T> | C | FileUnsettled> {
    try {
      return (await guard.alone([place], work)) ?? reject(requestId, 'unavailable')
    } catch (error) {
      return unsettledBy(requestId, error)
    } finally {
      await close(place.parent)
    }
  }

  const conflictAt = async (requestId: string, place: Place) =>
    answered(requestId, await swap.conflictAt(place))

  async function replaceAt(
    request: WriteRequest,
    place: Place,
    cleared: Cleared,
  ): ReturnType<Files['write']> {
    const { requestId, expected, expectedVersion, bytes, executable } = request
    const opened = await env.openTarget(request)
    if (opened.kind !== 'handle')
      return expected !== undefined && opened.kind === 'rejected' && opened.reason === 'conflict'
        ? conflictAt(requestId, place)
        : opened
    await close(opened.handle)
    const { stat } = opened
    // A file with a second name would come apart from it, so it is refused without a root too.
    if (!stat.isFile() || stat.nlink > 1n) return reject(requestId, 'unsupported')
    if (cleared.uncleared !== undefined) return refusedFor(requestId, cleared.uncleared)
    const to = { bytes, executable }
    if (expected === undefined) {
      if (expectedVersion !== undefined && versionOf(stat) !== expectedVersion)
        return reject(requestId, 'conflict')
      const swapped = await swap.replace(place, stat, to, expectedVersion)
      if (swapped.kind === 'done')
        return written(
          requestId,
          env.identityOf(swapped.value),
          'replaced',
          asideOf(swapped, cleared),
        )
      return swapped.kind === 'conflict'
        ? reject(requestId, 'conflict')
        : answered(requestId, swapped)
    }
    if (expected === 'absent') return reject(requestId, 'invalidInput')
    const condition = await conditionAt(kept, place.parent, stat, expected)
    if (isUnmet(condition)) return refusedFor(requestId, condition)
    const swapped = await swap.replaceContent(place, stat, to, condition)
    if (swapped.kind !== 'done') return answered(requestId, swapped)
    return written(requestId, env.identityOf(swapped.value), 'replaced', asideOf(swapped, cleared))
  }

  async function createAt(
    request: WriteRequest,
    place: Place,
    cleared: Cleared,
  ): ReturnType<Files['write']> {
    const { requestId, bytes, executable, named, expected } = request
    if (tokenOf(await place.parent.stat()).token !== named?.token)
      return reject(requestId, 'conflict')
    if ((await place.parent.swapWay()) === undefined) return reject(requestId, 'unsupported')
    if (cleared.uncleared !== undefined) return refusedFor(requestId, cleared.uncleared)
    const swapped = await swap.create(place, { bytes, executable })
    if (swapped.kind === 'done')
      return written(requestId, env.identityOf(swapped.value), 'created', asideOf(swapped, cleared))
    return swapped.kind === 'conflict' && expected === undefined
      ? reject(requestId, 'conflict')
      : answered(requestId, swapped)
  }

  async function replace(request: WriteRequest): ReturnType<Files['write']> {
    const place = await placeAt('write', request.path)
    if (place.ok)
      return aloneAt(request.requestId, place.value, cleared =>
        replaceAt(request, place.value, cleared),
      )
    const opened = await env.openTarget(request)
    if (opened.kind !== 'handle') return opened
    await close(opened.handle)
    return unknown(request.requestId)
  }

  return {
    conflictAt,
    conditionAt: (parent, was, expected) => conditionAt(kept, parent, was, expected),
    replaceStaged: swap.replaceStaged,
    async write(request, plainCreate) {
      const { requestId, path, mode, expected, executable } = request
      if (mode === 'replace') return replace(request)
      if (path.length > 1 && path.endsWith('/')) return reject(requestId, 'invalidInput')
      const refusal = await gate(paths, requestId, [{ path, effect: 'write' }])
      if (refusal !== undefined) return refusal
      const isPlain = expected === undefined && executable === undefined
      const place = await placeAt('write', path)
      if (!place.ok) return isPlain ? plainCreate() : failed(requestId, place.failure)
      return aloneAt(requestId, place.value, async cleared => {
        if (isPlain && (await place.value.parent.swapWay()) === undefined) return plainCreate()
        const answer = await createAt(request, place.value, cleared)
        // A directory may let a file be made in it and not moved: then it is written where it is to be.
        return isPlain && isBarred(answer) ? plainCreate() : answer
      })
    },
    async removeChecked(requestId, place, stat, { expected, cleared: { uncleared } }) {
      if (!stat.isFile() || stat.nlink > 1n) return reject(requestId, 'unsupported')
      if (uncleared !== undefined) return refusedFor(requestId, uncleared)
      const condition = await conditionAt(kept, place.parent, stat, expected)
      if (isUnmet(condition)) return refusedFor(requestId, condition)
      const swapped = await swap.removeContent(place, stat, condition)
      if (swapped.kind !== 'done') return answered(requestId, swapped)
      const { kept: aside } = swapped
      const value = { removed: tokenOf(stat), ...(aside && { kept: aside }) }
      return { kind: 'done', requestId, value }
    },
    async settle(path) {
      if (!(await isAnythingLeftBeside(path, system.fold))) return
      const place = await placeAt('read', path)
      if (!place.ok) return
      try {
        await guard.settle(place.value)
      } finally {
        await close(place.value.parent)
      }
    },
    async isShared(path, file) {
      const place = await placeAt('read', path)
      if (!place.ok) return true
      try {
        const names = await guard.alone(
          [place.value],
          async () => (await file.stat({ bigint: true })).nlink,
        )
        return names === undefined || names > 1n
      } finally {
        await close(place.value.parent)
      }
    },
    offered: at => offeredAt(env, at),
    listKept: request => listKept(request, env),
    readKept: request => readKept(request, env),
  }
}
