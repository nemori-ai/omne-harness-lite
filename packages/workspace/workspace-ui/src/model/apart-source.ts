import { extensionOf, kindOf } from '@omne-harness/file-kind'
import type { FileSource, SourceFacts } from '@omne-harness/file-view-contract'
import { identityOf } from './file-identity.ts'
import type { FileAt, FileReads } from './file-reads.ts'
import { savingOf } from './file-saving.ts'
import { GONE } from './file-standing.ts'
import type { FileWrites } from './file-writes.ts'

const NOT_THERE = { kind: 'refused', reason: '原来那个文件不在了，那里现在是另一个' } as const

/** What is left of a file whose path another has now: it cannot be read or saved, and what was typed goes elsewhere. */
export function apartFileSource(
  given: Readonly<{
    reads: FileReads
    writes: FileWrites
    file: FileAt
    apart: string
    name: string
    origin: string
  }> &
    Required<Pick<FileSource, 'openBeside' | 'saveElsewhere'>>,
): FileSource {
  const { reads, writes, file, apart, name, origin, openBeside, saveElsewhere } = given
  const mediaType = kindOf(extensionOf(name))?.mediaType
  const access = savingOf(
    file,
    { reads, writes },
    { sending: () => () => undefined, lookAgain: () => Promise.resolve(), saved: () => undefined },
  )
  const facts: SourceFacts = {
    name,
    origin: `${origin}（原来那份）`,
    ...(mediaType !== undefined && { mediaType }),
    bytes: 0,
    version: '',
    scriptsOpen: 'reading',
    access: access.kind === 'writable' ? { ...access, save: async () => NOT_THERE } : access,
    doubt: GONE,
  }
  return {
    identity: identityOf(file, apart),
    facts: () => facts,
    read: async () => ({ kind: 'gone' }),
    watch: () => () => undefined,
    openBeside,
    merge: asked => writes.merge(file.at, asked),
    saveElsewhere,
  }
}
