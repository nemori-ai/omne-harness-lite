import type { FileHandle } from 'node:fs/promises'
import { errorCode } from './host-paths.ts'

const NOT_FOR_DIRECTORIES: ReadonlySet<string | undefined> = new Set([
  'EINVAL',
  'ENOTSUP',
  'EOPNOTSUPP',
])

/** Some file systems take no such request for a directory: that is no failure of the disk. */
export async function syncNames(directory: FileHandle): Promise<void> {
  try {
    await directory.sync()
  } catch (error) {
    if (!NOT_FOR_DIRECTORIES.has(errorCode(error))) throw error
  }
}
