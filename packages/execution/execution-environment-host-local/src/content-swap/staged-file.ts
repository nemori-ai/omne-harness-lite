import { constants } from 'node:fs'
import { link, lstat, open, rename, unlink, type FileHandle } from 'node:fs/promises'
import { errorCode, fdPath, tokenOf, type FileStats } from '../host-paths.ts'
import { writeWhole } from './file-content.ts'
import type { Place } from './name-guard.ts'
import { sideNames } from './side-names.ts'

export type Replacement = Readonly<{ bytes: Uint8Array; executable: boolean | undefined }>

const stagedFlags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW

export function withExecutable(mode: bigint, executable: boolean | undefined): number {
  const permissions = Number(mode & 0o777n)
  if (executable === undefined) return permissions
  return executable ? permissions | ((permissions & 0o444) >> 2) : permissions & ~0o111
}

/** As far as the system allows: only a privileged process may give a file to another owner. */
async function ownedLike(file: FileHandle, was: FileStats): Promise<void> {
  const own = await file.stat({ bigint: true })
  if (own.uid === was.uid && own.gid === was.gid) return
  await file
    .chown(Number(was.uid), Number(was.gid))
    .catch(() => file.chown(Number(own.uid), Number(was.gid)))
    .catch(() => undefined)
}

/** Writes the new content to the disk under a name of its own, with the owner and permissions of what `was` there. */
export async function writeStaged(
  path: string,
  to: Replacement,
  was: FileStats | undefined,
  options: Readonly<{
    close(file: FileHandle): Promise<void>
    onCreated(stat: FileStats): Promise<void>
  }>,
): Promise<FileStats> {
  const file = await open(path, stagedFlags, was === undefined ? 0o666 : 0o600)
  try {
    await options.onCreated(await file.stat({ bigint: true }))
    await writeWhole(file, to.bytes)
    if (was !== undefined) await ownedLike(file, was)
    const { mode } = was ?? (await file.stat({ bigint: true }))
    if (was !== undefined || to.executable !== undefined)
      await file.chmod(withExecutable(mode, to.executable))
    await file.sync()
    return await file.stat({ bigint: true })
  } finally {
    await options.close(file)
  }
}

/** The number of an inode is given again at once to a file made after it, so the time it was made counts too. */
const isAt = (path: string, file: FileStats) =>
  lstat(path, { bigint: true }).then(
    found => tokenOf(found).token === tokenOf(file).token && found.birthtimeNs === file.birthtimeNs,
    error => {
      if (errorCode(error) === 'ENOENT') return false
      throw error
    },
  )

/** Names are taken in turn only within one network namespace: what stands under one may be of a change elsewhere. */
async function ownStaged({ parent, name }: Place, staged: FileStats): Promise<string> {
  const path = fdPath(parent, sideNames(name).staged)
  if (await isAt(path, staged)) return path
  throw Object.assign(new Error('another change has taken the name'), { code: 'EBUSY' })
}

export const renameInPlace = async (place: Place, staged: FileStats): Promise<void> =>
  rename(await ownStaged(place, staged), fdPath(place.parent, place.name))

/** Fails when the name is taken, so a new file never replaces anything. */
export const linkInPlace = async (place: Place, staged: FileStats): Promise<void> =>
  link(await ownStaged(place, staged), fdPath(place.parent, place.name))

export async function unlinkOwn(path: string, own: FileStats): Promise<void> {
  if (await isAt(path, own)) await unlink(path)
}
