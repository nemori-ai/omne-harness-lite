import type { WorkspaceFileEntryBody } from '@omne-harness/workspace-protocol'
import type {
  ConventionDone,
  ConventionFile,
  ConventionFiles,
  ConventionRead,
} from '../convention-point.ts'
import type { Move } from './change-names.ts'
import type { KeptAside } from './directory-conventions.ts'
import { fewAtOnce } from './few-at-once.ts'
import { pathBelow, ROOT } from './file-identity.ts'
import { joined, PART_BYTES, readParts } from './file-parts.ts'
import type { FileAt, FileReads } from './file-reads.ts'
import type { WatchedInstance } from './file-watch.ts'
import type { FileWrites } from './file-writes.ts'
import type { Seen, TreeEnd, TreeWrites } from './tree-writes.ts'
import { NO_WRITING, treeRefusal } from './words.ts'
import type { WriteFate } from './write-ends.ts'

const FOUND_AT_ONCE = 100
const TRIES = 3
const OUTSIDE = '这个路径不在这个目录里'
const NOT_SENT = '服务没有收到，再试一次'
const IS_LINK = '这是一个链接，这里不动它'

const outside = { kind: 'not-read', reason: OUTSIDE } as const
const notDone = (reason: string): ConventionDone => ({ kind: 'not-done', reason })

const isBelow = (path: string): boolean =>
  path.split('/').every(part => part !== '' && part !== '.' && part !== '..')

/** A drawing may read a directory of thousands at one go: the rest of the page still gets its answers meanwhile. */
const READS_AT_ONCE = 12

type Reads = Pick<FileReads, 'list' | 'look' | 'read' | 'find'>

export function readsInTurn(reads: Reads): Reads {
  const inTurn = fewAtOnce(READS_AT_ONCE)
  return {
    list: (...asked) => inTurn(() => reads.list(...asked)),
    look: (...asked) => inTurn(() => reads.look(...asked)),
    read: (...asked) => inTurn(() => reads.read(...asked)),
    find: (...asked) => inTurn(() => reads.find(...asked)),
  }
}

/** Where a path in a directory is in the instance; null when it leads out of the directory. */
export function placeIn(directory: string, path: string): string | null {
  if (path === ROOT) return directory
  return isBelow(path) ? pathBelow(directory, path) : null
}

/** What a path of the instance is called in the directory; null when it is not below it. */
export function nameIn(directory: string, path: string): string | null {
  const start = pathBelow(directory, '')
  return path.startsWith(start) ? path.slice(start.length) : null
}

function doneOf(end: WriteFate): ConventionDone {
  switch (end.kind) {
    case 'written':
      return { kind: 'done', version: end.version }
    case 'conflict':
      return { kind: 'conflict', version: end.version }
    case 'absent':
      return { kind: 'gone' }
    case 'denied':
      return notDone(NO_WRITING)
    case 'refused':
    case 'unavailable':
      return notDone(end.reason)
    case 'never-seen':
      return notDone(NOT_SENT)
    case 'unknown':
    case 'forgotten':
    case 'no-word':
      return { kind: 'unknown' }
  }
}

type MayKeep = Readonly<Partial<Record<KeptAside['what'], string | null>>>

const asideOf = (end: object): readonly KeptAside[] =>
  (['overwritten', 'leftover'] as const).flatMap(what => {
    const id = (end as MayKeep)[what]
    return typeof id === 'string' ? [{ what, id }] : []
  })

function changedOf(end: TreeEnd): ConventionDone {
  switch (end.kind) {
    case 'done':
      return { kind: 'done', version: null }
    case 'conflict':
      return { kind: 'conflict', version: null }
    case 'absent':
      return { kind: 'gone' }
    case 'denied':
      return notDone(NO_WRITING)
    case 'refused':
      return notDone(treeRefusal(end.reason))
    case 'unavailable':
      return notDone(end.why)
    case 'never-seen':
      return notDone(NOT_SENT)
    case 'unknown':
      return { kind: 'unknown' }
  }
}

export type ConventionFilesGiven = Readonly<{
  reads: Reads
  writes: Pick<FileWrites, 'names' | 'put' | 'fate'>
  changes: Pick<TreeWrites, 'change'>
  at: WatchedInstance
  directory: string
  canWrite: true | string
  moved: (move: Move) => void
  /** Hears of what another wrote at the same moment and was put away: the drawing is told only that its own was written. */
  setAside: (aside: readonly KeptAside[]) => void
}>

export function conventionFiles(given: ConventionFilesGiven): ConventionFiles {
  const { reads, writes, changes, at, directory, canWrite, moved, setAside } = given
  const placed = (path: string): FileAt | null => {
    const there = placeIn(directory, path)
    return there === null ? null : { at, path: there }
  }

  async function readRange(file: FileAt, from: number, to: number) {
    const first = await reads.read(file, from, Math.max(1, Math.min(PART_BYTES, to - from)))
    if (first.kind !== 'read') return first
    const { version, bytes: size, part } = first.value
    const rest = { from: from + part.byteLength, to: Math.min(to, size), version }
    if (rest.from >= rest.to)
      return { kind: 'read', value: { version, size, bytes: part.slice(0, to - from) } } as const
    const read = await readParts(rest, (at, limit) => reads.read(file, at, limit))
    if (read.kind !== 'read') return read
    return { kind: 'read', value: { version, size, bytes: joined([part, read.bytes]) } } as const
  }

  /** A file that is another by the time its end is read is read again. */
  async function read(
    path: string,
    { from, to }: Readonly<{ from: number; to: number }>,
  ): Promise<ConventionRead<ConventionFile>> {
    const file = placed(path)
    if (file === null) return outside
    for (let tries = 0; tries < TRIES; tries += 1) {
      const answer = await readRange(file, from, to)
      if (answer.kind !== 'other-version') return answer
    }
    return { kind: 'not-read', reason: '它一直在变，读不完' }
  }

  function told(end: WriteFate): ConventionDone {
    const aside = asideOf(end)
    if (aside.length > 0) setAside(aside)
    return doneOf(end)
  }

  /** A name that is refused so often that another will not do either is no name refused any more. */
  async function write(file: FileAt, content: string | Uint8Array, over: string | null) {
    for (;;) {
      const id = writes.names.next()
      const end = await writes.put(file, id, content, over)
      if (end.kind === 'name-refused') continue
      return told(end.kind === 'unknown' ? await writes.fate(at, id) : end)
    }
  }

  async function seenAs(
    file: FileAt,
    entry: WorkspaceFileEntryBody,
  ): Promise<Seen | ConventionDone> {
    if (entry.kind === 'link') return notDone(IS_LINK)
    if (entry.kind === 'directory') return { kind: 'directory', modifiedMs: entry.modifiedMs }
    const look = await reads.look(file)
    if (look.kind === 'gone') return { kind: 'gone' }
    if (look.kind === 'not-read') return notDone(look.reason)
    if (look.value.kind !== 'file' || look.value.modifiedMs !== entry.modifiedMs)
      return { kind: 'conflict', version: null }
    const read = await reads.read(file, 0, 1)
    if (read.kind === 'read') return { kind: 'file', version: read.value.version }
    return read.kind === 'gone' ? { kind: 'gone' } : notDone(read.reason)
  }
  const isSeen = (seen: Seen | ConventionDone): seen is Seen =>
    seen.kind === 'file' || seen.kind === 'directory'

  async function changing(
    path: string,
    run: (file: FileAt) => Promise<ConventionDone>,
  ): Promise<ConventionDone> {
    if (canWrite !== true) return notDone(canWrite)
    const file = path === ROOT ? null : placed(path)
    return file === null ? notDone(OUTSIDE) : run(file)
  }

  return {
    async list(path, after = null) {
      const file = placed(path)
      return file === null ? outside : reads.list(file, after)
    },
    read: (path, part = { from: 0, to: Infinity }) => read(path, part),
    async find({ by, wanted, everything = false, after, limit = FOUND_AT_ONCE, signal }) {
      const from = after === undefined ? undefined : placed(after.path)
      if (from === null) return outside
      const answer = await reads.find(
        { at, path: directory },
        {
          pattern: by === 'name' ? { by, name: wanted } : { by, text: wanted },
          everything,
          after: from === undefined ? null : { ...after, path: from.path },
          limit,
        },
        signal ?? new AbortController().signal,
      )
      if (answer.kind !== 'read') return answer
      const { hits, skipped, next } = answer.value
      const inHere = <T extends Readonly<{ path: string }>>(each: T): readonly T[] => {
        const path = nameIn(directory, each.path)
        return path === null ? [] : [{ ...each, path }]
      }
      const [onwards = null] = next === null ? [] : inHere(next)
      return { kind: 'read', value: { hits: hits.flatMap(inHere), skipped, next: onwards } }
    },
    write: (path, content, over) => changing(path, file => write(file, content, over)),
    makeDirectory: path =>
      changing(path, async file =>
        changedOf(await changes.change(file, { kind: 'make-directory' })),
      ),
    move: (path, entry, to) =>
      changing(path, async file => {
        const there = to === ROOT ? null : placed(to)
        if (there === null) return notDone(OUTSIDE)
        const seen = await seenAs(file, entry)
        if (!isSeen(seen)) return seen
        const end = await changes.change(file, { kind: 'move', to: there.path, seen })
        if (end.kind === 'done') moved({ from: file.path, to: there.path })
        return changedOf(end)
      }),
    remove: (path, entry) =>
      changing(path, async file => {
        const seen = await seenAs(file, entry)
        return isSeen(seen) ? changedOf(await changes.change(file, { kind: 'remove', seen })) : seen
      }),
  }
}
