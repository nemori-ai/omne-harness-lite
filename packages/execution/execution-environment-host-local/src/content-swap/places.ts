import { constants } from 'node:fs'
import { lstat, type FileHandle } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { FileEffect } from '@omne-harness/execution-environment-contract'
import {
  changeFailure,
  errorCode,
  fail,
  mapped,
  ok,
  openCodes,
  tokenOf,
  type CloseHandle,
  type Failure,
  type FileStats,
  type Outcome,
  type ScopedPaths,
} from '../host-paths.ts'
import { readFlags, type HeldSystem, type Place } from './held-directory.ts'
import { sideNames } from './side-names.ts'

export async function openedAt({ parent, name }: Place): Promise<FileHandle | undefined> {
  try {
    return await parent.open(name, readFlags)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined
    throw error
  }
}

export async function statAt({ parent, name }: Place): Promise<FileStats | undefined> {
  try {
    return await parent.look(name)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined
    throw error
  }
}

/** Why a file that is there may not be replaced: one that may not be written to is not. */
export async function replacementFailure(
  { parent, name }: Place,
  close: CloseHandle,
): Promise<Failure | undefined> {
  try {
    await close(await parent.open(name, constants.O_RDWR | constants.O_NONBLOCK))
    await parent.mayTake(name)
    return undefined
  } catch (error) {
    return changeFailure(error)
  }
}

export async function pathAt({ parent, name }: Place): Promise<string> {
  const at = await parent.whereabouts()
  if (at === undefined) throw new Error('the system does not say where the directory is')
  return join(at.path, name)
}

export const isSame = (left: FileStats, right: FileStats) =>
  tokenOf(left).token === tokenOf(right).token

/** The directory a path leads to and the name in it. Without a root the way there may pass through links. */
export const createPlaces =
  (paths: ScopedPaths, system: HeldSystem, close: CloseHandle) =>
  async (effect: FileEffect, path: string): Promise<Outcome<Place>> => {
    if (paths(effect).rooted) {
      const located = await paths(effect).locate(path)
      if (!located.ok || !located.value.isRoot) return located
      await close(located.value.parent)
      return fail('unsupported')
    }
    const name = path.slice(path.lastIndexOf('/') + 1)
    if (name === '' || name === '.' || name === '..') return fail('unsupported')
    try {
      const parent = await system.hold(dirname(path), { followLast: true })
      return ok({ parent, name })
    } catch (error) {
      return fail(mapped(openCodes, error) ?? 'unknown')
    }
  }

/** A look by the path alone, so that a read pays for no more than that when there is nothing to clear. */
export async function isAnythingLeftBeside(
  path: string,
  fold: HeldSystem['fold'],
): Promise<boolean> {
  const { held, staged, copied } = sideNames(basename(path), fold)
  const isThere = (name: string) =>
    lstat(join(dirname(path), name)).then(
      () => true,
      () => false,
    )
  return (await isThere(held)) || (await isThere(staged)) || (await isThere(copied))
}
