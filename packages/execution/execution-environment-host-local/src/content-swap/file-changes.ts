import type { FileHandle } from 'node:fs/promises'
import type {
  ContentCheckedChanges,
  ExpectedContent,
  FacilityResult,
  FileContentConflict,
  FileIdentity,
  FileKeptRef,
  FileSetAsideFull,
  FilesScope,
  FileSystemFacility,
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
import { contentCheckedAt } from './change-support.ts'
import { readKept } from './kept-reading.ts'
import { createPlaces, isAnythingLeftBeside } from './places.ts'
import {
  createFileSwap,
  type Condition,
  type FileSwap,
  type SwapStep,
  type Unswapped,
} from './file-swap.ts'
import type { KeptFiles } from './kept-files.ts'
import type { NameGuard, Place, Uncleared } from './name-guard.ts'

type Files = FileSystemFacility<unknown>
export type WriteRequest = Parameters<Files['write']>[0]
type Opened = Readonly<{ kind: 'handle'; handle: FileHandle; stat: FileStats }>

export type FileChangesEnvironment = Readonly<{
  paths: ScopedPaths
  scope: FilesScope
  guard: NameGuard
  onStep: ((step: SwapStep) => Promise<void>) | undefined
  kept: KeptFiles | undefined
  close: CloseHandle
  openTarget(request: WriteRequest): Promise<Opened | FacilityResult<never>>
  identityOf(stat: FileStats): FileIdentity
}>

export type Unmet = 'unsupported' | 'setAsideFull'

export function refusedFor(
  requestId: string,
  why: Unmet | Uncleared,
): FacilityResult<never> | FileSetAsideFull {
  return why === 'setAsideFull'
    ? { kind: 'rejected', requestId, reason: 'capacity', full: 'setAside' }
    : reject(requestId, why)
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
    checked: Readonly<{ expected: ExpectedContent; uncleared: Uncleared | undefined }>,
  ): ReturnType<Files['remove']>
  conflictAt(requestId: string, place: Place): Promise<FileContentConflict | FacilityResult<never>>
  /** What a change on this content needs here, or why there can be none. */
  conditionAt(parent: FileHandle, expected: ExpectedContent): Promise<Condition | Unmet>
  replaceStaged: FileSwap['replaceStaged']
  settle(path: string): Promise<void>
  /** Whether the open file has a second name while no change is under way that would give it one. */
  isShared(path: string, file: FileHandle): Promise<boolean>
  offered(at: FileHandle): Promise<ContentCheckedChanges>
  readKept(request: Parameters<Files['readKept']>[0]): ReturnType<Files['readKept']>
}>

const written = (
  requestId: string,
  identity: FileIdentity,
  writeEffect: 'created' | 'replaced',
  kept?: FileKeptRef,
): FacilityResult<FileWriteResult> => ({
  kind: 'done',
  requestId,
  value: { ...identity, writeEffect, ...(kept && { kept }) },
})

function answered(
  requestId: string,
  swapped: Unswapped,
): FacilityResult<never> | FileContentConflict {
  switch (swapped.kind) {
    case 'conflict':
      return { kind: 'rejected', requestId, reason: 'conflict', present: swapped.present }
    case 'refused':
      return reject(requestId, swapped.reason)
    case 'unknown':
      return unknown(requestId)
  }
}

async function conditionAt(
  kept: KeptFiles | undefined,
  parent: FileHandle,
  expected: ExpectedContent,
): Promise<Condition | Unmet> {
  const offered = await contentCheckedAt(parent, kept !== undefined)
  if (offered.kind === 'absent' || kept === undefined) return 'unsupported'
  return (await kept.hasRoom()) ? { expected, kept } : 'setAsideFull'
}

export function createFileChanges(env: FileChangesEnvironment): FileChanges {
  const { paths, guard, kept, close } = env
  const swap = createFileSwap(env)

  const placeAt = createPlaces(paths, close)

  async function aloneAt<T, C = never>(
    requestId: string,
    place: Place,
    work: (uncleared: Uncleared | undefined) => Promise<FacilityResult<T> | C>,
  ): Promise<FacilityResult<T> | C> {
    try {
      return (await guard.alone([place], work)) ?? reject(requestId, 'unavailable')
    } catch {
      return unknown(requestId)
    } finally {
      await close(place.parent)
    }
  }

  const conflictAt = async (requestId: string, place: Place) =>
    answered(requestId, await swap.conflictAt(place))

  async function replaceAt(
    request: WriteRequest,
    place: Place,
    uncleared: Uncleared | undefined,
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
    if (uncleared !== undefined) return refusedFor(requestId, uncleared)
    const to = { bytes, executable }
    if (expected === undefined) {
      if (expectedVersion !== undefined && versionOf(stat) !== expectedVersion)
        return reject(requestId, 'conflict')
      const swapped = await swap.replace(place, stat, to, expectedVersion)
      if (swapped.kind === 'done')
        return written(requestId, env.identityOf(swapped.value), 'replaced')
      return swapped.kind === 'conflict'
        ? reject(requestId, 'conflict')
        : answered(requestId, swapped)
    }
    if (expected === 'absent') return reject(requestId, 'invalidInput')
    const condition = await conditionAt(kept, place.parent, expected)
    if (typeof condition === 'string') return refusedFor(requestId, condition)
    const swapped = await swap.replaceContent(place, stat, to, condition)
    if (swapped.kind !== 'done') return answered(requestId, swapped)
    return written(requestId, env.identityOf(swapped.value), 'replaced', swapped.kept)
  }

  async function createAt(
    request: WriteRequest,
    place: Place,
    uncleared: Uncleared | undefined,
  ): ReturnType<Files['write']> {
    const { requestId, bytes, executable, named } = request
    if (tokenOf(await place.parent.stat({ bigint: true })).token !== named?.token)
      return reject(requestId, 'conflict')
    if ((await contentCheckedAt(place.parent, true)).kind === 'absent')
      return reject(requestId, 'unsupported')
    if (uncleared !== undefined) return refusedFor(requestId, uncleared)
    const swapped = await swap.create(place, { bytes, executable })
    return swapped.kind === 'done'
      ? written(requestId, env.identityOf(swapped.value), 'created')
      : answered(requestId, swapped)
  }

  async function replace(request: WriteRequest): ReturnType<Files['write']> {
    const place = await placeAt('write', request.path)
    if (place.ok)
      return aloneAt(request.requestId, place.value, uncleared =>
        replaceAt(request, place.value, uncleared),
      )
    const opened = await env.openTarget(request)
    if (opened.kind !== 'handle') return opened
    await close(opened.handle)
    return unknown(request.requestId)
  }

  return {
    conflictAt,
    conditionAt: (parent, expected) => conditionAt(kept, parent, expected),
    replaceStaged: swap.replaceStaged,
    async write(request, plainCreate) {
      const { requestId, path, mode, expected, executable } = request
      if (mode === 'replace') return replace(request)
      if (path.length > 1 && path.endsWith('/')) return reject(requestId, 'invalidInput')
      const isPlain = expected === undefined && executable === undefined
      if (!isPlain) {
        const refusal = await gate(paths, requestId, [{ path, effect: 'write' }])
        if (refusal !== undefined) return refusal
      }
      const place = await placeAt('write', path)
      if (!place.ok) return isPlain ? plainCreate() : failed(requestId, place.failure, 'notFound')
      return aloneAt(requestId, place.value, uncleared =>
        isPlain ? plainCreate() : createAt(request, place.value, uncleared),
      )
    },
    async removeChecked(requestId, place, stat, { expected, uncleared }) {
      if (!stat.isFile() || stat.nlink > 1n) return reject(requestId, 'unsupported')
      if (uncleared !== undefined) return refusedFor(requestId, uncleared)
      const condition = await conditionAt(kept, place.parent, expected)
      if (typeof condition === 'string') return refusedFor(requestId, condition)
      const swapped = await swap.removeContent(place, stat, condition)
      if (swapped.kind !== 'done') return answered(requestId, swapped)
      const value = { removed: tokenOf(stat), ...(swapped.kept && { kept: swapped.kept }) }
      return { kind: 'done', requestId, value }
    },
    async settle(path) {
      if (!(await isAnythingLeftBeside(path))) return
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
    offered: at => contentCheckedAt(at, kept !== undefined),
    readKept: request => readKept(request, env),
  }
}
