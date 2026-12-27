import { contentOf } from '@omne-harness/file-view-contract'
import type {
  FileContent,
  SettledSave,
  SourceAccess,
  SourceRead,
} from '@omne-harness/file-view-contract'
import { PART_BYTES, readParts } from './file-parts.ts'
import { unreadable, type FileAt, type FileReads } from './file-reads.ts'
import type { FileWrites } from './file-writes.ts'
import { NO_WRITING } from './words.ts'
import type { NameRefused, WriteFate, Written } from './write-ends.ts'

/** Not a version of anything: looking again finds out that it is not there. */
const NO_FILE = ''

const hasMetAnother = ({ kind }: Written | WriteFate): boolean =>
  kind === 'conflict' || kind === 'absent'

export type SavedThere = Readonly<{
  written: Written | NameRefused
  content: FileContent
  expected: string
}>

function settledOf(written: Exclude<Written, { kind: 'unknown' }>): SettledSave {
  switch (written.kind) {
    case 'written': {
      const { version, overwritten, leftover } = written
      return {
        kind: 'saved',
        version,
        ...(overwritten !== null && { aside: { id: overwritten } }),
        ...(leftover !== null && { leftover: { id: leftover } }),
      }
    }
    case 'conflict':
      return {
        kind: 'conflict',
        version: written.version ?? NO_FILE,
        ...(written.overwritten !== null && { aside: { id: written.overwritten } }),
      }
    case 'absent':
      return { kind: 'conflict', version: NO_FILE }
    case 'denied':
      return { kind: 'refused', reason: NO_WRITING }
    case 'refused':
    case 'unavailable':
      return written
  }
}

export type SaveTold = Readonly<{
  /** Hears of a save as it begins, and what it gives back of what became of it. */
  sending: (id: string) => (saved: SavedThere) => void
  lookAgain: () => Promise<void>
  /** Hears of a save that was made, and by which name. */
  saved: (version: string, id: string) => void
}>

/** What was written over, or left by a change that was stopped, by the name it was put away under. */
async function readAside(
  reads: Pick<FileReads, 'overwritten'>,
  of: FileAt['at'],
  id: string,
): Promise<SourceRead> {
  const at = (from: number, limit: number) => reads.overwritten(of, id, from, limit)
  const start = await at(0, PART_BYTES)
  if (start.kind !== 'read') return unreadable(start)
  const { version, bytes } = start.value
  const read = await readParts({ from: 0, to: bytes, version }, at)
  return read.kind === 'other-version' ? { kind: 'changed' } : unreadable(read)
}

/** Null when it cannot be read now, or is no text. */
export async function asideText(...asked: Parameters<typeof readAside>): Promise<string | null> {
  const read = await readAside(...asked)
  const content = read.kind === 'read' ? contentOf(read.bytes) : null
  return typeof content === 'string' ? content : null
}

/** How a file is saved. The draft is told that it met another version only once that one was looked at. */
export function savingOf(
  file: FileAt,
  { reads, writes }: Readonly<{ reads: FileReads; writes: FileWrites }>,
  { sending, lookAgain, saved }: SaveTold,
): SourceAccess {
  const told = (written: Parameters<typeof settledOf>[0], id: string): SettledSave => {
    if (written.kind === 'written') saved(written.version, id)
    return settledOf(written)
  }
  return {
    kind: 'writable',
    newSave: () => writes.names.next(),
    async save({ id, content, expected }) {
      const settle = sending(id)
      const written = await writes.put(file, id, content, expected)
      if (written.kind === 'unknown') return written
      settle({ written, content, expected })
      if (written.kind === 'name-refused') return { kind: 'renamed', press: writes.names.next() }
      const looked = lookAgain()
      if (hasMetAnother(written)) await looked
      return told(written, id)
    },
    async outcomeOf(id) {
      const fate = await writes.fate(file.at, id)
      if (hasMetAnother(fate)) await lookAgain()
      switch (fate.kind) {
        case 'never-seen':
          return { kind: 'never-arrived' }
        case 'forgotten':
          return {
            kind: fate.kind,
            ...(fate.overwritten && { aside: { id: fate.overwritten } }),
            ...(fate.leftover && { leftover: { id: fate.leftover } }),
          }
        case 'no-word':
          return { kind: fate.kind }
        case 'unknown':
          return { kind: 'forgotten' }
        default:
          return told(fate, id)
      }
    },
    readAside: ({ id }) => readAside(reads, file.at, id),
  }
}
