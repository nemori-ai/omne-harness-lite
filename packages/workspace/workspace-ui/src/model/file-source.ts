import { extensionOf, kindOf } from '@omne-harness/file-kind'
import {
  bytesOf,
  type FileContent,
  type FileRange,
  type FileSource,
  type SettledSave,
  type SourceAccess,
  type SourceFacts,
  type SourceNews,
  type SourceRead,
} from '@omne-harness/file-view-contract'
import type { WorkspaceFileChangeBody } from '@omne-harness/workspace-protocol'
import { authorOf, changeAt, ChangeNames } from './change-names.ts'
import { PART_BYTES, readParts } from './file-parts.ts'
import { identityOf } from './file-identity.ts'
import type { Answered, FileAt, FileReads, ReadPart } from './file-reads.ts'
import type { FileWrites, Written } from './file-writes.ts'
import { oneAtATime } from './one-at-a-time.ts'
import type { WatchInstance } from './shared-watch.ts'
import { notSaved, NO_WRITING } from './words.ts'

const GONE = '这个文件不在了，看到的是它最后的样子。'
/** A change is told of twice, once with who made it; the one that says so can be the later. */
const NAMED_WITHIN_MS = 400

export type WorkspaceFile = Readonly<{
  reads: FileReads
  writes: FileWrites
  watch: WatchInstance
  after: (ms: number, run: () => void) => () => void
  file: FileAt
  name: string
  origin: string
  /** `gone`: only a draft of it is left. */
  first: FirstLook | 'gone'
  /** The same file at another path of its workspace; null when it is not there either. */
  movedTo: (path: string) => Promise<FileSource | null>
}> &
  Required<Pick<FileSource, 'openBeside' | 'saveElsewhere'>>

/** The beginning of a file as it was just read, and why it cannot be saved: null when it can. */
export type FirstLook = Readonly<{ part: ReadPart; shut: string | null }>

type Seen = Readonly<{ version: string; bytes: number }>
type Lost = Readonly<{ kind: 'gone' }> | Readonly<{ kind: 'not-read'; reason: string }>

/** Reads the beginning of a file, and asks whether it can be saved. */
export async function lookAt(
  reads: FileReads,
  file: FileAt,
  limit: number,
): Promise<Answered<FirstLook>> {
  const [read, look] = await Promise.all([reads.read(file, 0, limit), reads.look(file)])
  if (read.kind !== 'read') return read
  const shut =
    look.kind !== 'read'
      ? look.kind === 'gone'
        ? '它不在了'
        : look.reason
      : notSaved(look.value.kind === 'file' ? look.value.saving : undefined)
  return { kind: 'read', value: { part: read.value, shut } }
}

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

/** A file of a workspace, to be seen as it is now and changed: it is looked at again when the files may have changed. */
export function workspaceFileSource(given: WorkspaceFile): FileSource {
  const { reads, writes, watch, file, name, origin } = given
  const mediaType = kindOf(extensionOf(name))?.mediaType
  const listeners = new Set<(news: SourceNews) => void>()
  const names = new ChangeNames()
  let first: ReadPart | null = given.first === 'gone' ? null : given.first.part
  let seen: Seen = first ?? { version: '', bytes: 0 }
  let shut = given.first === 'gone' ? null : given.first.shut
  let behind: string | null = null
  let lost: Lost | null = given.first === 'gone' ? { kind: 'gone' } : null
  let unread = false
  let stop: (() => void) | undefined
  let named: (() => void) | undefined

  const writable: SourceAccess = {
    kind: 'writable',
    newSave: () => writes.names.next(),
    async save({ id, content, expected }) {
      const nothingWritten = names.saving()
      const written = await writes.put(file, id, content, expected)
      if (written.kind === 'unknown') return written
      if (written.kind !== 'written') nothingWritten()
      if (written.kind === 'written' && seen.version === expected) wrote(written.version, content)
      const looked = lookAgain()
      // What stands there now has to be known before the draft is told that it is another.
      if (written.kind === 'conflict' || written.kind === 'absent') await looked
      if (written.kind === 'denied') close(NO_WRITING)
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

  const factsNow = (): SourceFacts => {
    const doubt =
      lost === null ? behind : lost.kind === 'gone' ? GONE : `现在读不到这个文件：${lost.reason}。`
    return {
      name,
      origin,
      ...(mediaType !== undefined && { mediaType }),
      bytes: seen.bytes,
      version: seen.version,
      scriptsOpen: 'reading',
      access: shut === null ? writable : { kind: 'read-only', reason: shut },
      ...(doubt !== null && { doubt }),
    }
  }
  let facts = factsNow()

  const isSame = (now: SourceFacts): boolean =>
    now.version === facts.version &&
    now.doubt === facts.doubt &&
    (now.access.kind === 'read-only' ? now.access.reason : null) ===
      (facts.access.kind === 'read-only' ? facts.access.reason : null)
  const tell = (by?: string, again = false): void => {
    const now = factsNow()
    const same = isSame(now)
    if (same && !again) return
    if (!same) facts = now
    for (const listener of listeners) listener({ kind: 'changed', ...(by !== undefined && { by }) })
  }
  const adopt = ({ version, bytes }: Seen, by?: string): void => {
    if (version !== seen.version) first = null
    seen = { version, bytes }
    lost = null
    const again = unread
    unread = false
    tell(by, again)
  }
  function wrote(version: string, content: FileContent): void {
    first = null
    seen = { version, bytes: bytesOf(content).byteLength }
    facts = factsNow()
  }
  function close(reason: string): void {
    shut = reason
    tell()
  }

  const nameOfIt = (): Promise<void> =>
    new Promise(resolve => {
      const cancel = given.after(NAMED_WITHIN_MS, resolve)
      named = () => {
        cancel()
        resolve()
      }
    })
  const lookAgain = oneAtATime(async () => {
    const answer = await lookAt(reads, file, 1)
    if (answer.kind !== 'read') {
      lost = answer
      names.take()
      return tell()
    }
    const { part } = answer.value
    const before = seen
    if (part.version !== seen.version && !names.isNamed) await nameOfIt()
    named = undefined
    // Something newer was learned while it waited for a name.
    if (seen !== before) return void lookAgain()
    shut = answer.value.shut
    adopt(part, names.take())
  })

  async function moveTo(path: string): Promise<void> {
    const to = await given.movedTo(path)
    if (to === null) return void lookAgain()
    for (const listener of listeners) listener({ kind: 'moved', to })
  }
  function hear(change: WorkspaceFileChangeBody | null): void {
    if (change === null) return void lookAgain()
    const at = changeAt(change, file.path)
    if (at.kind === 'elsewhere') return
    if (at.kind === 'moved') return void moveTo(at.to)
    names.hear(authorOf(change.by))
    if (names.isNamed) named?.()
    void lookAgain()
  }

  const readRange = async ({ from, to }: FileRange): Promise<SourceRead> => {
    if (lost?.kind === 'gone') await lookAgain()
    if (lost?.kind === 'gone') return lost
    const { version } = facts
    const read = await readParts({ from, to, version }, async (at, limit) =>
      at === 0 && first !== null && first.part.byteLength >= limit
        ? { kind: 'read', value: { ...first, part: first.part.subarray(0, limit) } }
        : reads.read(file, at, limit),
    )
    if (read.kind === 'read') return read
    if (read.kind === 'other-version') {
      adopt(read.part)
      return { kind: 'changed' }
    }
    unread = true
    return unreadable(read)
  }

  return {
    identity: identityOf(file),
    facts: () => facts,
    read: (range = { from: 0, to: facts.bytes }) =>
      readRange({ from: range.from, to: Math.min(range.to, facts.bytes) }),
    watch(listener) {
      listeners.add(listener)
      if (stop === undefined) {
        stop = watch(file.at, {
          heard: hear,
          behind: why => {
            behind = why
            tell()
          },
        })
        void lookAgain()
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        stop?.()
        stop = undefined
      }
    },
    openBeside: given.openBeside,
    merge: asked => writes.merge(file.at, asked),
    saveElsewhere: given.saveElsewhere,
  }
}

function unreadable(
  read: Extract<SourceRead, { kind: 'read' }> | Exclude<Answered<never>, { kind: 'read' }>,
): SourceRead {
  return read.kind === 'not-read' ? { kind: 'unreadable', reason: read.reason } : read
}
