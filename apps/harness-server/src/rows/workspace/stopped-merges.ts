import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

/** A merge writes the contents it was given into a directory of its own and removes it, unless its process is stopped. */
export async function clearStoppedMerges(directory: string): Promise<void> {
  const names = await readdir(directory).catch(() => [])
  await Promise.all(
    names
      .filter(name => name.startsWith('merge-'))
      .map(name => rm(join(directory, name), { recursive: true, force: true })),
  )
}
