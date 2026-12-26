import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, statfs } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  pathSegments,
  type CopyDirectories,
  type RelativePath,
} from '@omne-harness/workspace-contract'

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code

/** Null for what is not there. */
const look = (path: string) =>
  lstat(path).catch(error => {
    if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') return null
    throw error
  })

async function isReachedThroughLink(root: string, path: RelativePath): Promise<boolean> {
  let at = root
  for (const segment of pathSegments(path).slice(0, -1)) {
    at = join(at, segment)
    if ((await look(at))?.isSymbolicLink() === true) return true
  }
  return false
}

/** What is there already came with the checkpoint, and stays. */
async function copyFileOver(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true })
  await copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE).catch(error => {
    if (codeOf(error) !== 'EEXIST') throw error
  })
}

async function take(from: string, to: string, path: RelativePath, left: RelativePath[]) {
  const [source, target] = [join(from, path), join(to, path)]
  const found = await look(source)
  if (found?.isFile() === true) return copyFileOver(source, target)
  if (found?.isDirectory() !== true) return void left.push(path)
  await mkdir(target, { recursive: true })
  for (const name of await readdir(source))
    await take(from, to, `${path}/${name}` as RelativePath, left)
}

export const localCopyDirectories: CopyDirectories = {
  async freeBytes(directory) {
    const { bavail, bsize } = await statfs(directory, { bigint: true })
    return Number(bavail * bsize)
  },

  isThere: async directory => (await look(directory))?.isDirectory() === true,

  async bring({ from, to, paths }) {
    const left: RelativePath[] = []
    for (const path of paths)
      if (await isReachedThroughLink(from, path)) left.push(path)
      else await take(from, to, path, left)
    return left
  },
}
