import type { FileContent, SettledSave, SourceAccess } from '@omne-harness/file-view-contract'
import { PART_BYTES, readParts } from './file-parts.ts'
import { unreadable, type FileAt, type FileReads } from './file-reads.ts'
import type { FileWrites } from './file-writes.ts'
import { NO_WRITING } from './words.ts'
import type { Written } from './write-ends.ts'

export type SavedThere = Readonly<{ written: Written; content: FileContent; expected: string }>

function settledOf(written: Exclude<Written, { kind: 'unknown' }>): SettledSave {
  switch (written.kind) {
    case 'written': {
      const { version, overwritten } = written
      return { kind: 'saved', version, ...(overwritten !== null && { aside: { id: overwritten } }) }
    }
    // Reading it again finds out that it is not there.
    case 'absent':
    case 'conflict':
      return { kind: 'conflict' }
    case 'denied':
      return { kind: 'refused', reason: NO_WRITING }
    case 'refused':
    case 'unavailable':
      return written
  }
}

/** How a file is saved. `sending` hears of a save as it begins, and what it gives back of what became of it: the draft
 * is told only after that is over. */
export function savingOf(
  file: FileAt,
  { reads, writes }: Readonly<{ reads: FileReads; writes: FileWrites }>,
  sending: () => (saved: SavedThere) => Promise<void>,
): SourceAccess {
  return {
    kind: 'writable',
    newSave: () => writes.names.next(),
    async save({ id, content, expected }) {
      const settle = sending()
      const written = await writes.put(file, id, content, expected)
      if (written.kind === 'unknown') return written
      await settle({ written, content, expected })
      return settledOf(written)
    },
    async outcomeOf(id) {
      const fate = await writes.fate(file.at, id)
      switch (fate.kind) {
        case 'never-seen':
          return { kind: 'never-arrived' }
        case 'forgotten':
        case 'no-word':
          return { kind: fate.kind }
        case 'unknown':
          return { kind: 'forgotten' }
        default:
          return settledOf(fate)
      }
    },
    async readAside({ id }) {
      const at = (from: number, limit: number) => reads.overwritten(file.at, id, from, limit)
      const start = await at(0, PART_BYTES)
      if (start.kind !== 'read') return unreadable(start)
      const { version, bytes } = start.value
      const read = await readParts({ from: 0, to: bytes, version }, at)
      return read.kind === 'other-version' ? { kind: 'changed' } : unreadable(read)
    },
  }
}
