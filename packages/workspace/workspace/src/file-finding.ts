import type { ChangeRecord } from './txn.ts'
import {
  CHANGE_BOUNDS,
  type ChangedFile,
  type ContentsAnswer,
  type ContentVersion,
  type FileStamp,
  type RelativePath,
  type TouchedHere,
  type WorkspaceContents,
} from '@omne-harness/workspace-contract'
import type { Root } from './instance-place.ts'
import type { WorkspaceStore } from './store.ts'

export type FileFindingDependencies = Readonly<{
  store: Pick<WorkspaceStore, 'changes' | 'changesFrom'>
  contents: Pick<WorkspaceContents, 'stat' | 'read'>
  now: () => number
  after: (ms: number, run: () => void) => () => void
}>

/** A file is written before its change is on record: one so young may still be told of by a record. */
const SETTLE_MS = 1_000
const LOOK_AGAIN_MS = 100
const PAGES_AT_ONCE = 20
const LOOKS_AT_ONCE = 16

export type Now =
  | Readonly<{ kind: 'file'; stamp: FileStamp; version: ContentVersion | null }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'untold' }>

type Read = Readonly<{ changes: readonly ChangeRecord[]; position: number; isAll: boolean }>

export class NotRead extends Error {}
export class Replaced extends Error {}

const isSame = (left: FileStamp | null, right: FileStamp): boolean =>
  left !== null &&
  left.sizeBytes === right.sizeBytes &&
  Math.floor(left.modifiedMs) === Math.floor(right.modifiedMs)

export const isIn = (path: string, directory: string): boolean =>
  path === directory || path.startsWith(`${directory}/`)

async function inBatches<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const done: R[] = []
  for (let at = 0; at < items.length; at += LOOKS_AT_ONCE)
    done.push(...(await Promise.all(items.slice(at, at + LOOKS_AT_ONCE).map(run))))
  return done
}

function valueOf<T>(answer: ContentsAnswer<T>): T | 'absent' | 'untold' {
  switch (answer.kind) {
    case 'read':
      return answer.value
    case 'absent':
      return 'absent'
    case 'refused':
      return 'untold'
    case 'replaced':
      throw new Replaced()
    case 'unavailable':
      throw new NotRead(answer.diagnostic)
  }
}

const leavesIt = (file: ChangedFile, path: string, version: ContentVersion | null): boolean =>
  file.kind === 'written' ? file.path === path && file.after === version : version === null

/** The files of the reader that changes it passed over changed, as when it might not read them then. */
type Late = Readonly<{ files: readonly TouchedHere[]; changes: readonly ChangeRecord[] }>
const NOT_LATE: Late = { files: [], changes: [] }

type Asking = Readonly<{
  instance: string
  start: number
  files: readonly TouchedHere[]
  root: Root
  signal: AbortSignal
}>

const changedAtLeast = ({ file, now }: Readonly<{ file: TouchedHere; now: Now }>): number =>
  now.kind === 'file' ? now.stamp.modifiedMs - SETTLE_MS : file.knownMs

/** Finds how the touched files of an instance are now, what is on record of them, and what no record tells of. */
export function createFileFinding(deps: FileFindingDependencies) {
  const { store, contents, now } = deps
  const pause = (ms: number, signal: AbortSignal) =>
    new Promise<void>(resolve => {
      const cancel = deps.after(ms, resolve)
      signal.addEventListener('abort', () => (cancel(), resolve()), { once: true })
    })

  async function startOf(instance: string, atMs: number): Promise<number> {
    const read = await store.changesFrom(instance, Math.floor(atMs))
    if (read.kind !== 'read') throw new NotRead('store')
    return read.value
  }

  async function readFrom(instance: string, after: number): Promise<Read> {
    const changes: ChangeRecord[] = []
    let position = after
    for (let page = 0; page < PAGES_AT_ONCE; page++) {
      const read = await store.changes({
        instance,
        after: position,
        limit: CHANGE_BOUNDS.page,
        atMs: now(),
      })
      if (read.kind !== 'read') throw new NotRead('store')
      changes.push(...read.value.changes)
      position = Math.max(position, read.value.position)
      if (position >= read.value.latest) return { changes, position, isAll: true }
    }
    return { changes, position, isAll: false }
  }

  const lookAt = (root: Root, known: ReadonlyMap<RelativePath, TouchedHere>) => {
    const looked = new Map<RelativePath, Promise<Now>>()
    const look = async (path: RelativePath): Promise<Now> => {
      const found = valueOf(await contents.stat({ ...root, path }))
      if (found === 'absent') return { kind: 'absent' }
      if (found === 'untold' || found.kind !== 'file') return { kind: 'untold' }
      const stamp = { sizeBytes: found.bytes, modifiedMs: found.modifiedMs }
      const before = known.get(path)
      if (before !== undefined && !before.isGone && isSame(before.stamp, stamp))
        return { kind: 'file', stamp, version: before.version }
      const read = valueOf(await contents.read({ ...root, path }, { from: 0, bytes: 1 }))
      if (read === 'absent') return { kind: 'absent' }
      return { kind: 'file', stamp, version: read === 'untold' ? null : read.version }
    }
    return (path: RelativePath): Promise<Now> => {
      const held = looked.get(path) ?? look(path)
      looked.set(path, held)
      return held
    }
  }

  async function differing(
    files: readonly TouchedHere[],
    look: (path: RelativePath) => Promise<Now>,
  ) {
    const found = await inBatches(files, async file => ({ file, now: await look(file.path) }))
    return found.filter(({ file, now: is }) => {
      if (file.isGone || is.kind === 'untold') return false
      if (is.kind === 'absent') return true
      return !isSame(file.stamp, is.stamp) && (is.version === null || is.version !== file.version)
    })
  }
  type Differing = Awaited<ReturnType<typeof differing>>

  const unexplained = (found: Differing, changes: readonly ChangeRecord[]): Differing =>
    found.filter(({ file, now: is }) => {
      const version = is.kind === 'file' ? is.version : null
      if (is.kind === 'file' && version === null) return true
      const last = changes
        .flatMap(({ files }) => files)
        .findLast(each => isIn(file.path, each.kind === 'moved' ? each.from : each.path))
      return last === undefined || !leavesIt(last, file.path, version)
    })

  /** Those no record tells of, once it had time to; `read` is as far as that was waited for. `late`: those a record passed over tells of. */
  async function settled({
    instance,
    start,
    files,
    root,
    signal,
  }: Asking): Promise<
    Readonly<{ read: Read; look: ReturnType<typeof lookAt>; strange: Differing; late: Late }>
  > {
    const known = new Map(files.map(file => [file.path, file]))
    const waitedFrom = now()
    for (;;) {
      const look = lookAt(root, known)
      const read = await readFrom(instance, start)
      if (!read.isAll) return { read, look, strange: [], late: NOT_LATE }
      let late = NOT_LATE
      let strange = unexplained(await differing(files, look), read.changes)
      if (strange.length > 0) {
        const from = await startOf(instance, Math.min(...strange.map(changedAtLeast)))
        if (from < start) {
          const { changes } = await readFrom(instance, from)
          const all = strange
          strange = unexplained(all, changes)
          late = {
            files: all
              .filter(each => !strange.includes(each))
              .map(({ file }) => ({ ...file, sinceMs: file.knownMs + 1 })),
            changes: changes.filter(({ position }) => position <= start),
          }
        }
      }
      const isYoung = ({ now: is }: Differing[number]) =>
        is.kind === 'file'
          ? Math.abs(now() - is.stamp.modifiedMs) < SETTLE_MS
          : now() - waitedFrom < SETTLE_MS
      if (now() - waitedFrom >= SETTLE_MS || !strange.some(isYoung))
        return { read, look, strange, late }
      // It was not waited for: whoever asks next is told of these.
      if (signal.aborted)
        return { read, look, late, strange: strange.filter(found => !isYoung(found)) }
      await pause(LOOK_AGAIN_MS, signal)
    }
  }

  return { startOf, settled }
}
