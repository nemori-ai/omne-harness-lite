import { realpath } from 'node:fs/promises'
import { segmentsBelow } from '@omne-harness/execution-environment-contract'
import { errorCode } from './host-paths.ts'
import { hostPlatform } from './host-platform.ts'

/** Whether a process of this user works in a directory or below it, whoever started it. */
export async function anyWorkingBelow(directory: string): Promise<'none' | 'some' | 'unavailable'> {
  const { workingDirectories, pathStyle } = hostPlatform()
  if (workingDirectories === undefined) return 'unavailable'
  try {
    const real = await realpath(directory)
    const all = await workingDirectories()
    // This process is among them, or the listing told of nothing.
    if (all.length === 0) return 'unavailable'
    return all.some(path => segmentsBelow(real, path, pathStyle) !== undefined) ? 'some' : 'none'
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? 'none' : 'unavailable'
  }
}
