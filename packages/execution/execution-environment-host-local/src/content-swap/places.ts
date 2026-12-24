import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { FileEffect } from '@omne-harness/execution-environment-contract'
import {
  fail,
  mapped,
  ok,
  openCodes,
  type CloseHandle,
  type Outcome,
  type ScopedPaths,
} from '../host-paths.ts'
import type { Place } from './name-guard.ts'
import { sideNames } from './side-names.ts'

/** The directory a path leads to and the name in it. Without a root the way there may pass through links. */
export const createPlaces =
  (paths: ScopedPaths, close: CloseHandle) =>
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
      const parent = await open(dirname(path), constants.O_RDONLY | constants.O_DIRECTORY)
      return ok({ parent, name })
    } catch (error) {
      return fail(mapped(openCodes, error) ?? 'unknown')
    }
  }

/** A look by the path alone, so that a read pays for no more than that when there is nothing to clear. */
export async function isAnythingLeftBeside(path: string): Promise<boolean> {
  const { held, staged } = sideNames(basename(path))
  const isThere = (name: string) =>
    lstat(join(dirname(path), name)).then(
      () => true,
      () => false,
    )
  return (await isThere(held)) || (await isThere(staged))
}
