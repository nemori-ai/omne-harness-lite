import type { FileHandle } from 'node:fs/promises'
import { errorCode, tokenOf, type FileStats } from '../host-paths.ts'
import { writeWhole } from './file-content.ts'
import { createFlags, type HeldDirectory, type Place } from './held-directory.ts'
import { sideNames } from './side-names.ts'
import { stepped } from './turn-work.ts'

export type Replacement = Readonly<{ bytes: Uint8Array; executable: boolean | undefined }>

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

export type Like = Readonly<{ name: string; stat: FileStats }>

/** Writes the new content to the disk under a name of its own, with the owner, permissions and traits of what it is `like`. */
export async function writeStaged(
  { parent, name }: Place,
  to: Replacement,
  like: Like | undefined,
  options: Readonly<{
    close(file: FileHandle): Promise<void>
    onCreated(stat: FileStats): Promise<void>
    onLeft(stat: FileStats): void
  }>,
): Promise<FileStats> {
  const was = like?.stat
  const file = await parent.open(name, createFlags, was === undefined ? 0o666 : 0o600)
  try {
    await options.onCreated(await file.stat({ bigint: true }))
    await writeWhole(file, to.bytes)
    if (was !== undefined) await ownedLike(file, was)
    const { mode } = was ?? (await file.stat({ bigint: true }))
    if (was !== undefined || to.executable !== undefined)
      await file.chmod(withExecutable(mode, to.executable))
    if (like !== undefined) await parent.copyTraits(like.name, name)
    await file.sync()
    stepped()
    return await file.stat({ bigint: true })
  } finally {
    const left = await file.stat({ bigint: true }).catch(() => undefined)
    if (left !== undefined) options.onLeft(left)
    await options.close(file)
  }
}

/** The number of an inode is given again at once to a file made after it, so the time it was made counts too. */
const isAt = ({ parent, name }: Place, file: FileStats) =>
  parent.look(name).then(
    found => tokenOf(found).token === tokenOf(file).token && found.birthtimeNs === file.birthtimeNs,
    error => {
      if (errorCode(error) === 'ENOENT') return false
      throw error
    },
  )

/** Names are taken in turn only within one network namespace: what stands under one may be of a change elsewhere. */
async function ownStaged(
  { parent, name }: Place,
  staged: FileStats,
  as: 'staged' | 'copied' = 'staged',
): Promise<string> {
  const side = sideNames(name, parent.fold)[as]
  if (await isAt({ parent, name: side }, staged)) return side
  throw Object.assign(new Error('another change has taken the name'), { code: 'EBUSY' })
}

export const renameInPlace = async (
  place: Place,
  staged: FileStats,
  as?: 'copied',
): Promise<void> => place.parent.moveOver(await ownStaged(place, staged, as), place)

/** Fails when the name is taken, so a new file never replaces anything. */
export const moveInPlace = async (
  place: Place,
  staged: FileStats,
  as?: 'copied',
): ReturnType<HeldDirectory['moveToFree']> =>
  place.parent.moveToFree(await ownStaged(place, staged, as), place)

export async function setBeside(place: Place, staged: FileStats): Promise<void> {
  const { parent, name } = place
  await parent.moveToFree(await ownStaged(place, staged), {
    parent,
    name: sideNames(name, parent.fold).held,
  })
}

const isRefusal = (error: unknown) => ['EACCES', 'EPERM'].includes(errorCode(error) ?? '')

/** Only for what never stood where others could write into it. */
export async function unlinkOwn(place: Place, own: FileStats): Promise<void> {
  const { parent, name } = place
  if (!(await isAt(place, own))) return
  try {
    await parent.remove(name)
  } catch (error) {
    if (!isRefusal(error)) throw error
    await parent.loosen(name)
    await parent.remove(name)
  }
}
