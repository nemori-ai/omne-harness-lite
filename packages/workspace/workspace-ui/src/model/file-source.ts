import {
  bytesOf,
  type FileRange,
  type FileSource,
  type SourceNews,
  type SourceRead,
} from '@omne-harness/file-view-contract'
import type { WorkspaceFileChangeBody } from '@omne-harness/workspace-protocol'
import { authorOf, changeAt, ChangeNames } from './change-names.ts'
import { identityOf } from './file-identity.ts'
import { readParts } from './file-parts.ts'
import { unreadable, type FileReads, type ReadPart } from './file-reads.ts'
import { fileRoad, type RoadGiven } from './file-road.ts'
import { savingOf, type SavedThere, type SaveTold } from './file-saving.ts'
import { FileStanding, lookAt, type FirstSeen } from './file-standing.ts'
import type { FileWrites } from './file-writes.ts'
import { oneAtATime } from './one-at-a-time.ts'
import type { SavedHearing } from './saved-hearing.ts'
import type { WatchInstance } from './shared-watch.ts'
import { NO_WRITING } from './words.ts'

/** A change is told of twice, once with who made it; the one that says so can be the later. */
const NAMED_WITHIN_MS = 400

export type WorkspaceFile = Readonly<{
  reads: FileReads
  writes: FileWrites
  watch: WatchInstance
  after: (ms: number, run: () => void) => () => void
  name: string
  origin: string
  first: FirstSeen
  hearing: SavedHearing
  /** Somebody looks at it from now on, until what it gives back is called. */
  looked: () => () => void
}> &
  RoadGiven &
  Required<Pick<FileSource, 'openBeside' | 'saveElsewhere'>> &
  Pick<SaveTold, 'saved'>

/** A wait that somebody can end before its time. */
function nameWait(after: WorkspaceFile['after']) {
  let end: (() => void) | undefined
  return {
    end: () => end?.(),
    over: () =>
      new Promise<void>(resolve => {
        const done = (): void => {
          end = undefined
          resolve()
        }
        const cancel = after(NAMED_WITHIN_MS, done)
        end = () => {
          cancel()
          done()
        }
      }),
  }
}

/** A file of a workspace, to be seen as it is now and changed: it is looked at again when the files may have changed. */
export function workspaceFileSource(given: WorkspaceFile): FileSource {
  const { reads, writes, watch, trails, file, name, origin, hearing } = given
  const listeners = new Set<(news: SourceNews) => void>()
  const road = fileRoad(given, to => {
    for (const listener of listeners) listener({ kind: 'moved', to })
  })
  const names = new ChangeNames()
  const naming = nameWait(given.after)
  let hasUnread = false
  let stop: (() => void) | undefined
  const standing = new FileStanding(
    {
      name,
      origin,
      writable: savingOf(
        file,
        { reads, writes },
        {
          sending,
          lookAgain: () => lookAgain(),
          saved(version, id) {
            hearing.saved(id, version)
            given.saved(version, id)
          },
        },
      ),
    },
    given.first,
  )

  function tell(news: SourceNews, again = false): void {
    if (standing.settle() || again) for (const listener of listeners) listener(news)
  }
  function adopt(part: ReadPart, by?: string): void {
    standing.see(part)
    standing.lost = null
    tell({ kind: 'changed', ...(by !== undefined && { by }) }, hasUnread)
    hasUnread = false
  }

  const lookAgain = oneAtATime(async () => {
    if (await road.hasLeft()) return
    const answer = await lookAt(reads, file, 1)
    if (answer.kind !== 'not-read') {
      const version = answer.kind === 'read' ? answer.value.part.version : null
      if (await road.isOther(version, standing)) return
    }
    if (answer.kind !== 'read') {
      standing.lost = answer
      names.take()
      return tell({ kind: 'changed' })
    }
    if (await road.isNoMore(answer.value)) return
    const { part, shut } = answer.value
    const before = standing.seen
    if (part.version !== before.version && !names.isNamed) await naming.over()
    // Something newer was learned while it waited for a name.
    if (standing.seen !== before) return void lookAgain()
    standing.shut = shut
    adopt(part, names.take())
  })

  function remark(words: string | null): void {
    standing.remark = words
    tell({ kind: 'changed' })
  }

  function sending(id: string): (saved: SavedThere) => void {
    const nothingWritten = names.saving()
    hearing.sending(id)
    return ({ written, content, expected }) => {
      if (written.kind !== 'written') nothingWritten()
      else if (standing.seen.version === expected) {
        standing.see({ version: written.version, bytes: bytesOf(content).byteLength })
        standing.settle()
      }
      if (written.kind !== 'denied') return
      standing.shut = NO_WRITING
      tell({ kind: 'changed' })
    }
  }

  function hear(change: WorkspaceFileChangeBody | null): void {
    if (change === null) return void lookAgain()
    const at = changeAt(change, file.path)
    // Of a move the trails tell.
    if (at.kind !== 'touched') return
    names.hear(authorOf(change.by))
    if (names.isNamed) naming.end()
    void lookAgain()
  }

  const readRange = async ({ from, to }: FileRange): Promise<SourceRead> => {
    if (standing.lost?.kind === 'gone') await lookAgain()
    if (standing.lost?.kind === 'gone') return standing.lost
    const { first, facts } = standing
    const read = await readParts({ from, to, version: facts.version }, async (at, limit) =>
      at === 0 && first !== null && first.part.byteLength >= limit
        ? { kind: 'read', value: { ...first, part: first.part.subarray(0, limit) } }
        : reads.read(file, at, limit),
    )
    if (read.kind === 'read') return read
    if (read.kind === 'other-version') {
      if (await road.isOther(read.part.version, standing)) return { kind: 'gone' }
      adopt(read.part)
      return { kind: 'changed' }
    }
    hasUnread = true
    return unreadable(read)
  }

  return {
    identity: identityOf(file),
    facts: () => standing.facts,
    read: (range = { from: 0, to: standing.facts.bytes }) =>
      readRange({ from: range.from, to: Math.min(range.to, standing.facts.bytes) }),
    watch(listener) {
      listeners.add(listener)
      if (stop === undefined) {
        const stops = [
          given.looked(),
          watch(file.at, {
            heard: hear,
            behind: why => {
              standing.behind = why
              tell({ kind: 'changed' })
            },
          }),
          trails.subscribe(() => {
            if (!road.isHere()) void lookAgain()
          }),
          hearing.look(remark),
        ]
        stop = () => stops.forEach(each => each())
        void lookAgain()
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        stop?.()
        stop = undefined
        standing.remark = null
        standing.settle()
      }
    },
    openBeside: given.openBeside,
    merge: asked => writes.merge(file.at, asked),
    saveElsewhere: given.saveElsewhere,
  }
}
