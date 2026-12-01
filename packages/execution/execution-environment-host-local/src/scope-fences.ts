import {
  scopeRootOf,
  scopeRoots,
  type FileEffect,
  type FilesScope,
} from '@omne-harness/execution-environment-contract'

export type RootAt<T> = (path: string) => T | undefined

export type FenceSide<T> = Readonly<{ at: RootAt<T>; all: readonly T[] }>

export type ScopeFences<T> = Readonly<Record<FileEffect, FenceSide<T> | undefined>>

/** One fence per distinct root, shared by both sides; a path goes to the deepest root it lies below.
 *  A side of one root hands every path to that root, whose own fence answers a path outside it. */
export function scopeFences<T extends object>(
  scope: FilesScope,
  make: (root: string) => T,
  platform: NodeJS.Platform = process.platform,
): ScopeFences<T> {
  const made = new Map<string, T>()
  const fenceOf = (root: string): T => {
    const known = made.get(root)
    if (known !== undefined) return known
    const fresh = make(root)
    made.set(root, fresh)
    return fresh
  }
  const side = (effect: FileEffect): FenceSide<T> | undefined => {
    const roots = scopeRoots(scope, effect)
    if (roots === undefined) return undefined
    const all = roots.map(fenceOf)
    const sole = all.length === 1 ? all[0] : undefined
    return {
      all,
      at: path => {
        const root = scopeRootOf(scope, effect, path, platform)
        return root === undefined ? sole : fenceOf(root)
      },
    }
  }
  return { read: side('read'), write: side('write') }
}

export function pickFences<T, U>(
  fences: ScopeFences<T>,
  pick: (fence: T) => U,
): Readonly<Record<FileEffect, RootAt<U> | undefined>> {
  const side = (found: FenceSide<T> | undefined): RootAt<U> | undefined => {
    if (found === undefined) return undefined
    return path => {
      const fence = found.at(path)
      return fence === undefined ? undefined : pick(fence)
    }
  }
  return { read: side(fences.read), write: side(fences.write) }
}
