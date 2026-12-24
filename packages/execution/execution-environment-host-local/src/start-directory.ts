import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import type { FacilityReason } from '@omne-harness/execution-environment-contract'
import { errorCode } from './host-paths.ts'

const REFUSALS: Readonly<Record<string, FacilityReason>> = {
  ENOENT: 'notFound',
  ENOTDIR: 'notDirectory',
  EACCES: 'notAuthorized',
  EPERM: 'notAuthorized',
}

/** Why nothing can start in a directory; undefined when the directory is no reason. */
export async function startDirectoryRefusal(path: string): Promise<FacilityReason | undefined> {
  try {
    if (!(await stat(path)).isDirectory()) return 'notDirectory'
    await access(path, constants.X_OK)
    return undefined
  } catch (error) {
    return REFUSALS[errorCode(error) ?? '']
  }
}

export const spawnRefusal = async (cwd: string): Promise<FacilityReason> =>
  (await startDirectoryRefusal(cwd)) ?? 'unavailable'
