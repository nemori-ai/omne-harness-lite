import { join, relative, sep } from 'node:path'
import { canonicalHostPath } from '@omne-harness/execution-environment-host-local'
import {
  declarationOver,
  relativePath,
  ROOT_PATH,
  type RelativePath,
} from '@omne-harness/workspace-contract'

/** Alike in two spellings that a disk may take for one name; whether it does, only the disk tells. */
export const folded = (path: string): string => path.normalize('NFC').toLowerCase()

/** Where a path below the root of an instance is, as the disk writes it; null when it is not below that root. */
export async function onDisk(root: string, path: RelativePath): Promise<RelativePath | null> {
  if (path === ROOT_PATH) return path
  const real = await canonicalHostPath(join(root, path), true)
  return real === undefined ? null : relativePath(relative(root, real).split(sep).join('/'))
}

/** What is declared nearest over a directory. The same directory written in another way is that directory. */
export async function declaredOnDisk<D extends Readonly<{ path: RelativePath }>>(
  root: string,
  declared: readonly D[],
  directory: RelativePath,
): Promise<D | null> {
  const within = `${folded(directory)}/`
  const maybe = declared.filter(
    ({ path }) => path === ROOT_PATH || within.startsWith(`${folded(path)}/`),
  )
  const placed = await Promise.all(
    maybe.map(async each => {
      const path = await onDisk(root, each.path)
      return path === null ? [] : [{ path, each }]
    }),
  )
  return declarationOver(placed.flat(), directory)?.each ?? null
}
