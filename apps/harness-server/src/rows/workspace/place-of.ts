import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'
import type { Access, WorkspaceId } from '@omne-harness/legal-identity'
import type { InstanceId, Read, WorkspaceInstances } from '@omne-harness/workspace-contract'

export type PlaceFound = Readonly<{
  workspace: WorkspaceId
  instance: InstanceId
  /** From the root of the instance; null for the root itself. */
  directory: string | null
}>

const NOTHING_THERE = new Set(['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'EPERM', 'ENAMETOOLONG'])

/** Where the path really leads when a directory stands there. Null: none does, as far as this server can see. */
async function standing(path: string): Promise<string | null> {
  try {
    const real = await realpath(path)
    return (await stat(real)).isDirectory() ? real : null
  } catch (error) {
    if (NOTHING_THERE.has((error as NodeJS.ErrnoException).code ?? '')) return null
    throw error
  }
}

/** The workspace a directory belongs to, for those who know it by its path. Null: there is no such directory, or no instance of the asker holds it; the two are not told apart. */
export async function placeOfDirectory(
  instances: Pick<WorkspaceInstances<unknown>, 'enclosing'> | undefined,
  access: Access<unknown>,
  path: string,
): Promise<Read<PlaceFound | null>> {
  if (instances === undefined)
    return { kind: 'unavailable', diagnostic: 'the workspace row is not there' }
  const none = { kind: 'read', value: null } as const
  const real = isAbsolute(path) && !path.includes('\0') ? await standing(path) : null
  if (real === null) return none
  const found = await instances.enclosing(access, real)
  if (found.kind === 'unavailable') return found
  if (found.kind === 'none') return none
  const { workspace, instance, address } = found
  const directory = relative(address, real).split(sep).join('/') || null
  return { kind: 'read', value: { workspace, instance, directory } }
}
