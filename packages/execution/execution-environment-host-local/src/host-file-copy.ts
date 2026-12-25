import type { FileHandle } from 'node:fs/promises'
import type {
  FacilityResult,
  FileIdentity,
  FileSystemFacility,
} from '@omne-harness/execution-environment-contract'
import { createFlags, readFlags, type Place } from './content-swap/held-directory.ts'
import { replacementFailure } from './content-swap/places.ts'
import { sideNames } from './content-swap/side-names.ts'
import { moveInPlace, renameInPlace, unlinkOwn } from './content-swap/staged-file.ts'
import { stepped } from './content-swap/turn-work.ts'
import {
  changeFailure,
  failed,
  mapped,
  openCodes,
  reject,
  tokenOf,
  unknown,
  type CloseHandle,
  type FileStats,
} from './host-paths.ts'

type Files = FileSystemFacility<unknown>
type CopyRequest = Parameters<Files['copy']>[0]

type Copying = Readonly<{
  close: CloseHandle
  isReadRooted: boolean
  identityOf(stat: FileStats): FileIdentity
}>

type CopyEnds = Readonly<{
  source: Place
  target: Place
  sourceStat: FileStats
  targetStat: FileStats | undefined
}>

/** Put on the disk part by part, so that the last part does not take as long as all of them. */
const SYNCED_BYTES = 16 * 1024 * 1024
/** What says that it has no length may have content all the same, as what the system makes when it is read. */
const UNSIZED_BYTES = 4 * 1024 * 1024

/** As much as there was when it began: one that is written to meanwhile may never come to its end. */
async function pump(from: FileHandle, to: FileHandle): Promise<void> {
  const most = Number((await from.stat()).size) || UNSIZED_BYTES
  const buffer = Buffer.allocUnsafe(64 * 1024)
  let position = 0
  let synced = 0
  while (position < most) {
    const wanted = Math.min(buffer.length, most - position)
    const { bytesRead } = await from.read(buffer, 0, wanted, position)
    if (bytesRead === 0) return
    let written = 0
    while (written < bytesRead) {
      const { bytesWritten } = await to.write(buffer, written, bytesRead - written)
      if (bytesWritten <= 0) throw new Error('a write made no progress')
      written += bytesWritten
    }
    position += bytesRead
    if (position - synced >= SYNCED_BYTES) {
      await to.datasync()
      synced = position
    }
    stepped()
  }
}

export async function copyBetween(
  copying: Copying,
  request: CopyRequest,
  { source, target, sourceStat, targetStat }: CopyEnds,
): ReturnType<Files['copy']> {
  const { close } = copying
  const { requestId } = request
  if (!sourceStat.isFile()) return reject(requestId, 'unsupported')
  if (targetStat !== undefined && (!targetStat.isFile() || targetStat.nlink > 1n))
    return reject(requestId, 'unsupported')
  const barred = targetStat && (await replacementFailure(target, close))
  if (barred !== undefined) return failed(requestId, barred)
  let input: FileHandle
  try {
    input = await source.parent.open(source.name, readFlags)
  } catch (error) {
    return failed(requestId, mapped(openCodes, error) ?? 'unknown')
  }
  try {
    return await copyFrom(copying, request, input, sourceStat, target)
  } catch {
    return unknown(requestId)
  } finally {
    await close(input)
  }
}

async function copyFrom(
  copying: Copying,
  request: CopyRequest,
  input: FileHandle,
  sourceStat: FileStats,
  target: Place,
): ReturnType<Files['copy']> {
  const { requestId } = request
  const stat = await input.stat({ bigint: true })
  if (!stat.isFile() || tokenOf(stat).token !== tokenOf(sourceStat).token)
    return reject(requestId, 'conflict')
  if (copying.isReadRooted && stat.nlink > 1n) return reject(requestId, 'notAuthorized')
  const mode = Number(stat.mode & 0o777n)
  const result =
    request.replace || (await target.parent.swapWay()) !== undefined
      ? await copyStaged(copying, request, input, target, mode)
      : await copyNew(copying, requestId, input, target, mode)
  if (result !== undefined) return result
  const copied = await target.parent.look(target.name).catch(() => undefined)
  if (copied === undefined) return unknown(requestId)
  const identity = copying.identityOf(copied)
  return { kind: 'done', requestId, value: { source: tokenOf(sourceStat), target: identity } }
}

async function copyNew(
  { close }: Copying,
  requestId: string,
  input: FileHandle,
  target: Place,
  mode: number,
): Promise<FacilityResult<never> | undefined> {
  let output: FileHandle
  try {
    output = await target.parent.open(target.name, createFlags, mode)
  } catch (error) {
    return failed(requestId, changeFailure(error))
  }
  try {
    await pump(input, output)
    await output.sync()
    stepped()
    await target.parent.sync()
    return undefined
  } catch {
    return unknown(requestId)
  } finally {
    await close(output)
  }
}

async function copyStaged(
  { close }: Copying,
  { requestId, replace }: CopyRequest,
  input: FileHandle,
  target: Place,
  mode: number,
): Promise<FacilityResult<never> | undefined> {
  const { parent } = target
  const at = { parent, name: sideNames(target.name, parent.fold).copied }
  let output: FileHandle
  try {
    output = await parent.open(at.name, createFlags, mode)
  } catch (error) {
    return failed(requestId, changeFailure(error))
  }
  let staged = await output.stat({ bigint: true })
  let isMade = false
  try {
    try {
      await pump(input, output)
      await output.sync()
      stepped()
    } finally {
      staged = await output.stat({ bigint: true })
    }
    await (replace
      ? renameInPlace(target, staged, 'copied')
      : moveInPlace(target, staged, 'copied'))
    isMade = true
    await unlinkOwn(at, staged).catch(() => undefined)
    await parent.sync()
    return undefined
  } catch (error) {
    if (isMade) return unknown(requestId)
    await unlinkOwn(at, staged).catch(() => undefined)
    return failed(requestId, changeFailure(error))
  } finally {
    await close(output)
  }
}
