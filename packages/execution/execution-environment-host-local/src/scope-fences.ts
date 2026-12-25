import {
  scopeRootOf,
  scopeRoots,
  type FacilityResult,
  type FileEffect,
  type FilesScope,
  type PathStyle,
} from '@omne-harness/execution-environment-contract'

export type RootAt<T> = (path: string) => T | undefined

export type FenceSide<T> = Readonly<{ at: RootAt<T>; all: readonly T[] }>

export type ScopeFences<T> = Readonly<Record<FileEffect, FenceSide<T> | undefined>>

/** One fence per distinct root, shared by both sides; a path goes to the deepest root it lies below.
 *  A side of one root hands every path to that root, whose own fence answers a path outside it. */
export function scopeFences<T extends object>(
  scope: FilesScope,
  make: (root: string) => T,
  style: PathStyle,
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
        const root = scopeRootOf(scope, effect, path, style)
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

type Refusal = Promise<FacilityResult<never> | undefined>

/** A handle is closed below any root of the scope: it was issued by a read or a write. */
export function closeRefusalBy(
  fences: ScopeFences<unknown>,
  below: (requestId: string, path: string, effect: FileEffect) => Refusal,
) {
  const refusalOf = async (requestId: string, path: string, effect: FileEffect) =>
    fences[effect] === undefined ? undefined : below(requestId, path, effect)
  return async (requestId: string, path: string): Refusal => {
    const refusal = await refusalOf(requestId, path, 'read')
    return refusal === undefined || (await refusalOf(requestId, path, 'write')) === undefined
      ? undefined
      : refusal
  }
}
