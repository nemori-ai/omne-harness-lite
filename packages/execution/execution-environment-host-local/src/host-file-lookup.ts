import { isAbsolute } from 'node:path'
import type { ObjectToken } from '@omne-harness/execution-environment-contract'
import { fail, ok, type Outcome } from './host-paths.ts'

export type FoundFile = Readonly<{ object: ObjectToken; size: number; directory: string }>

/** Looks for a regular file below a root. Only a missing final name in an opened parent proves absence. */
export type FileLookup = (path: string) => Promise<Outcome<FoundFile | null>>

/** What a helper told of a file, held to what a lookup promises. */
export function lookupResult(result: {
  info: { type: string; token: string; size: number }
  directory?: string
}): Outcome<FoundFile> {
  if (result.info.type !== 'file') return fail('unsupported')
  if (!result.directory || !isAbsolute(result.directory)) return fail('unknown')
  return ok({
    object: { token: result.info.token },
    size: result.info.size,
    directory: result.directory,
  })
}
