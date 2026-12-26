import type { FenceSide, ScopeFences } from './scope-fences.ts'
import {
  fail,
  type CloseHandle,
  type HostPaths,
  type HostPathsCore,
  type ScopedPaths,
} from './host-paths.ts'

/** Where no root is set and no directory is held open: a file is reached by its path alone. */
export const unrootedPaths: HostPaths = {
  rooted: false,
  available: async () => false,
  checkPath: async () => 'unavailable',
  openDirectory: async () => fail('unavailable'),
  locate: async () => fail('unavailable'),
  nearestAncestor: async () => fail('unavailable'),
}

/** The paths of a side of several roots: each path goes to the bound core of the root it lies below. */
function fencedPaths(
  side: FenceSide<HostPathsCore>,
  bound: (core: HostPathsCore) => HostPaths,
  unrooted: HostPaths,
): HostPaths {
  const at = (path: string) => {
    const found = side.at(path)
    return found === undefined ? undefined : bound(found)
  }
  const outside = fail('notAuthorized')
  return Object.freeze({
    rooted: true,
    async available() {
      const roots = await Promise.all(side.all.map(found => bound(found).available()))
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
export function bindScoped(
  fences: ScopeFences<HostPathsCore>,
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
  const side = (found: FenceSide<HostPathsCore> | undefined) => {
    if (found === undefined) return unrooted
    const [sole, ...others] = found.all
    return sole !== undefined && others.length === 0
      ? bound(sole)
      : fencedPaths(found, bound, unrooted)
  }
  const read = side(fences.read)
  const write = side(fences.write)
  return effect => (effect === 'read' ? read : write)
}
