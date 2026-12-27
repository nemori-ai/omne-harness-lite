import {
  pathSegments,
  type CannotWrite,
  type ContentVersion,
  type ContentsWrite,
  type ContentsWritten,
  type FileRefusal,
  type NoRoom,
  type PutAside,
  type RelativePath,
  type WorkspaceContents,
  type WriteRefusal,
} from '@omne-harness/workspace-contract'
import { versionOf } from '../content-parts.ts'
import type { Root } from '../instance-place.ts'
import type { FileBetween } from './trees.ts'

export type FileGiven = Readonly<{
  file: FileBetween
  /** Null where there is none, or none that could be read whole. */
  from: Uint8Array | null
  to: Uint8Array | null
}>

export type FileCame =
  | (Readonly<{ kind: 'written' }> & PutAside)
  | Readonly<{ kind: 'elsewhere'; overwritten: string | null }>
  | Readonly<{ kind: 'cannot'; why: CannotWrite }>
  | Readonly<{ kind: 'no-room' }>
  | Readonly<{ kind: 'gone' }>
  | Readonly<{ kind: 'away'; reason: string }>
  | (Readonly<{ kind: 'unknown' }> & PutAside)

const REFUSED: Partial<Record<WriteRefusal, CannotWrite>> = {
  'is-link': 'link',
  'through-link': 'link',
  shared: 'shared',
  'no-access': 'read-only',
  'too-large': 'too-large',
  'not-a-file': 'in-the-way',
  'not-a-directory': 'in-the-way',
}
export const whyRefused = (reason: WriteRefusal | FileRefusal): CannotWrite =>
  REFUSED[reason] ?? 'file-system'

const roomIn = (room: NoRoom): FileCame =>
  room.what === 'too-large-to-keep' ? { kind: 'cannot', why: 'too-large' } : { kind: 'no-room' }

export function cameOf(written: ContentsWritten): FileCame {
  switch (written.kind) {
    case 'written':
    case 'unknown':
      return written
    case 'conflict':
      return { kind: 'elsewhere', overwritten: written.overwritten }
    case 'absent':
      return { kind: 'elsewhere', overwritten: null }
    case 'refused':
      return { kind: 'cannot', why: whyRefused(written.reason) }
    case 'full':
      return roomIn(written.room)
    case 'replaced':
      return { kind: 'gone' }
    case 'unavailable':
      return { kind: 'away', reason: written.diagnostic }
  }
}

function writeOf({ file, from, to }: FileGiven): ContentsWrite | null {
  const isWhole = (file.from === null) === (from === null) && (file.to === null) === (to === null)
  if (!isWhole) return null
  const over: ContentVersion | 'absent' = from === null ? 'absent' : versionOf(from)
  if (to === null)
    return over === 'absent' ? null : { kind: 'remove', seen: { kind: 'file', version: over } }
  const program = {
    was: file.from?.isExecutable ?? false,
    becomes: file.to?.isExecutable ?? false,
  }
  return { kind: 'put', bytes: to, over, program }
}

export type FileWriting = Pick<WorkspaceContents, 'stat' | 'write'>

export const fileWriterIn = (contents: FileWriting, root: Root) => {
  const made = new Set<RelativePath>()

  async function makeDirectoriesTo(path: RelativePath): Promise<void> {
    const above = pathSegments(path).slice(0, -1)
    for (const [index] of above.entries()) {
      const directory = above.slice(0, index + 1).join('/') as RelativePath
      if (made.has(directory)) continue
      const at = { ...root, path: directory }
      if ((await contents.stat(at)).kind === 'absent')
        await contents.write(at, { kind: 'make-directory' })
      made.add(directory)
    }
  }

  return async function write(given: FileGiven): Promise<FileCame> {
    const { file } = given
    const asked = writeOf(given)
    if (asked === null) return { kind: 'cannot', why: 'too-large' }
    if (file.from === null) await makeDirectoriesTo(file.path)
    return cameOf(await contents.write({ ...root, path: file.path }, asked))
  }
}
