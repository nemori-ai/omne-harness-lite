import { constants } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import type { FileStats } from '../host-paths.ts'
import { writeWhole } from './file-content.ts'

export type Replacement = Readonly<{ bytes: Uint8Array; executable: boolean | undefined }>

const stagedFlags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW

function withExecutable(mode: bigint, executable: boolean | undefined): number {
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
  options: Readonly<{ close(file: FileHandle): Promise<void>; onCreated(): Promise<void> }>,
): Promise<FileStats> {
  const file = await open(path, stagedFlags, was === undefined ? 0o666 : 0o600)
  try {
    await options.onCreated()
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
