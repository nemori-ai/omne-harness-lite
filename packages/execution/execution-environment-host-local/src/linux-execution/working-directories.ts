import { readdir, readlink } from 'node:fs/promises'
import { join } from 'node:path'

export async function workingDirectories(): Promise<readonly string[]> {
  const pids = (await readdir('/proc')).filter(name => /^\d+$/u.test(name))
  // One that ended meanwhile works nowhere, and one of another user is not told of.
  const found = await Promise.all(
    pids.map(pid => readlink(join('/proc', pid, 'cwd')).catch(() => null)),
  )
  return found.filter(path => path !== null)
}
