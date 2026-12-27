import { join, relative, sep } from 'node:path'
import { canonicalHostPath } from '@omne-harness/execution-environment-host-local'
import { relativePath, ROOT_PATH, type RelativePath } from '@omne-harness/workspace-contract'

/** Alike in two spellings that a disk may take for one name; whether it does, only the disk tells. */
export const folded = (path: string): string => path.normalize('NFC').toLowerCase()

/** Where a path below the root of an instance is, as the disk writes it; null when it is not below that root. */
export async function onDisk(root: string, path: RelativePath): Promise<RelativePath | null> {
  if (path === ROOT_PATH) return path
  const real = await canonicalHostPath(join(root, path), true)
  return real === undefined ? null : relativePath(relative(root, real).split(sep).join('/'))
}
