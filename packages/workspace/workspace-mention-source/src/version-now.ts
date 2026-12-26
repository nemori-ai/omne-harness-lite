import type { Access } from '@omne-harness/legal-identity'
import {
  STILL_CHANGING,
  type FileAt,
  type FileLooked,
  type FilesAnswer,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import type { Reach } from './reach.ts'

/** Up to here a file is read to tell what version it is. */
const COMPARED_BYTES = 64 * 1024 * 1024

type File = Extract<FileLooked, { kind: 'file' }>
/** Null: it is too long to read for this, or was written to all the while. */
export type VersionNow = Readonly<{ version: string | null; lines?: number }>

export async function versionNow<P>(
  { files, names }: Reach<P>,
  { signal, ...access }: Access<P> & Readonly<{ signal: AbortSignal }>,
  at: FileAt & Readonly<{ path: RelativePath }>,
  { bytes, version }: File,
  countsLines = false,
): Promise<FilesAnswer<VersionNow>> {
  if (bytes > COMPARED_BYTES) {
    const readable = await names.readable(access, at, [at.path])
    if (readable.kind !== 'read') return readable
    return readable.value.has(at.path)
      ? { kind: 'read', value: { version: version ?? null } }
      : { kind: 'absent' }
  }
  if (version !== undefined && !countsLines) return { kind: 'read', value: { version } }
  const range = { from: 0, bytes: 1, ...(countsLines && { countsLines }) }
  const read = await files.read(access, at, range, signal)
  return read.kind === 'unavailable' && read.diagnostic === STILL_CHANGING
    ? { kind: 'read', value: { version: null } }
    : read
}
