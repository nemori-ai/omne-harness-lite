import { statfs } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import type { ContentCheckedChanges } from '@omne-harness/execution-environment-contract'
import { fdDir } from '../host-paths.ts'

/** Local file systems only: what another machine wrote may not be seen in time. */
const LINKING: ReadonlyMap<bigint, string> = new Map([
  [0xef53n, 'ext2, ext3, ext4'],
  [0x58465342n, 'xfs'],
  [0x9123683en, 'btrfs'],
  [0x01021994n, 'tmpfs'],
  [0x794c7630n, 'overlayfs'],
  [0xf2f52010n, 'f2fs'],
  [0x2fc12fc1n, 'zfs'],
])

/** Whether a file can be given a second name here, which is how it is put in place whole or not at all. */
export async function canLink(at: FileHandle): Promise<boolean> {
  const type = await statfs(fdDir(at), { bigint: true }).then(
    found => found.type,
    () => undefined,
  )
  return type !== undefined && LINKING.has(type)
}

export async function contentCheckedAt(
  at: FileHandle,
  canKeep: boolean,
): Promise<ContentCheckedChanges> {
  if (!canKeep) return { kind: 'absent', why: 'nowhereToKeep' }
  return (await canLink(at))
    ? { kind: 'offered', by: 'link' }
    : { kind: 'absent', why: 'fileSystem' }
}
