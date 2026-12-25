import { constants } from 'node:fs'
import { mkdtemp, open, rm, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProviderFacts } from '@omne-harness/execution-environment-contract'
import { errorCode } from '../host-paths.ts'
import { descriptorPath } from './held-directory.ts'

export async function probeLinuxFilesPrerequisite(
  directory: string = tmpdir(),
): Promise<ProviderFacts['prerequisites']> {
  if (process.platform !== 'linux') return 'unsatisfied'
  let made: string
  try {
    made = await mkdtemp(join(directory, 'omne-probe-'))
  } catch {
    return 'unknown'
  }
  try {
    const opened = await open(made, constants.O_RDONLY | constants.O_DIRECTORY)
    try {
      const file = `${descriptorPath(opened)}/probe`
      const created = await open(
        file,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
        0o600,
      )
      await created.close()
      await unlink(file)
      return 'satisfied'
    } catch (error) {
      const code = errorCode(error)
      return code === 'ENOENT' || code === 'ENOTDIR' ? 'unsatisfied' : 'unknown'
    } finally {
      await opened.close().catch(() => undefined)
    }
  } catch {
    return 'unknown'
  } finally {
    await rm(made, { recursive: true, force: true }).catch(() => undefined)
  }
}
