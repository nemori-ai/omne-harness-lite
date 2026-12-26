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
  /** It cannot be read at the moment, as while it is being written. */
  | Readonly<{ kind: 'passing' }>

type Read = Readonly<{ changes: readonly ChangeRecord[]; position: number; isAll: boolean }>
type Look = (path: RelativePath) => Promise<Now>
type VersionOf = (path: RelativePath) => Promise<ContentVersion | null>
type Differing = readonly Readonly<{ file: TouchedHere; now: Now }>[]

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

type Asking = Readonly<{
  instance: string
  start: number
  files: readonly TouchedHere[]
  root: Root
  mayRead(path: RelativePath): Promise<boolean>
  signal: AbortSignal
}>

/** What is found of the files that are not as the reader knew them. `changes`: with those before the start, for the `late` ones. `strange`: no record tells of these; `left`: nor of these, and whoever asks next is told. */
export type Settled = Readonly<{
  look: Look
  /** Read where the reader knows of none, though it is as the reader left it. */
  versionOf: VersionOf
  position: number
  changes: readonly ChangeRecord[]
  late: ReadonlySet<RelativePath>
  strange: Differing
  left: ReadonlySet<RelativePath>
}>

const pathsOf = (found: Differing): ReadonlySet<RelativePath> =>
  new Set(found.map(({ file }) => file.path))

/** Told of last while it was being written: that it still is, no record will explain. */
const wasChanging = ({ isCompared, knownMs, stamp }: TouchedHere): boolean =>
  isCompared && stamp !== null && knownMs - stamp.modifiedMs < SETTLE_MS

function unexplained(found: Differing, changes: readonly ChangeRecord[]): Differing {
  const files = changes.flatMap(change => change.files)
  return found.filter(({ file, now: is }) => {
    const version = is.kind === 'file' ? is.version : null
    if (is.kind === 'file' && version === null) return true
    const last = files.findLast(each =>
      isIn(file.path, each.kind === 'moved' ? each.from : each.path),
    )
    return last === undefined || !leavesIt(last, file.path, version)
  })
}

export function createFileFinding(deps: FileFindingDependencies) {
  const { store, contents, now } = deps
  const pause = (ms: number, signal: AbortSignal) =>
    new Promise<void>(resolve => {
      const ended = (): void => {
        cancel()
        signal.removeEventListener('abort', ended)
        resolve()
      }
      const cancel = deps.after(ms, ended)
      signal.addEventListener('abort', ended, { once: true })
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

  function lookAt(root: Root, known: ReadonlyMap<RelativePath, TouchedHere>) {
    const looked = new Map<RelativePath, Promise<Now>>()
    const read = async (path: RelativePath) => {
      const part = valueOf(await contents.read({ ...root, path }, { from: 0, bytes: 1 }))
      return part === 'absent' ? part : part === 'untold' ? null : part.version
    }
    const found = async (path: RelativePath): Promise<Now> => {
      const thing = valueOf(await contents.stat({ ...root, path }))
      if (thing === 'absent') return { kind: 'absent' }
      if (thing === 'untold' || thing.kind !== 'file') return { kind: 'untold' }
      const stamp = { sizeBytes: thing.bytes, modifiedMs: thing.modifiedMs }
      const before = known.get(path)
      if (before !== undefined && !before.isGone && isSame(before.stamp, stamp))
        return { kind: 'file', stamp, version: before.version }
      const version = await read(path)
      return version === 'absent' ? { kind: 'absent' } : { kind: 'file', stamp, version }
    }
    const kept = (path: RelativePath) =>
      found(path).catch((error: unknown): Now => {
        if (error instanceof Replaced) throw error
        return { kind: 'passing' }
      })
    const look: Look = path => {
      const held = looked.get(path) ?? kept(path)
      looked.set(path, held)
      return held
    }
    const versionOf: VersionOf = async path => {
      const is = await look(path)
      if (is.kind !== 'file' || is.version !== null) return is.kind === 'file' ? is.version : null
      const version = await read(path).catch(() => null)
      return version === 'absent' ? null : version
    }
    return { look, versionOf }
  }

  async function differing(files: readonly TouchedHere[], look: Look): Promise<Differing> {
    const found = await inBatches(files, async file => ({ file, now: await look(file.path) }))
    return found.filter(({ file, now: is }) => {
      if (is.kind === 'untold' || is.kind === 'passing') return false
      if (file.isGone) return file.isTold && is.kind === 'file'
      if (is.kind === 'absent') return true
      return !isSame(file.stamp, is.stamp) && (is.version === null || is.version !== file.version)
    })
  }

  /** What the reader was not told of when its place went past it, as while it might not read the file. */
  async function passedOver(instance: string, start: number, found: Differing) {
    const from = await startOf(instance, Math.min(...found.map(({ file }) => file.knownMs)))
    if (from >= start) return []
    const { changes } = await readFrom(instance, from)
    return changes.filter(({ position }) => position <= start)
  }

  async function settled(asking: Asking): Promise<Settled> {
    const { instance, start, files, root, signal } = asking
    const known = new Map(files.map(file => [file.path, file]))
    const allowed = new Map<RelativePath, Promise<boolean>>()
    const mayRead = (path: RelativePath) => {
      const held = allowed.get(path) ?? asking.mayRead(path)
      allowed.set(path, held)
      return held
    }
    const waitedFrom = now()
    for (;;) {
      const looking = lookAt(root, known)
      const { look } = looking
      const read = await readFrom(instance, start)
      const { position } = read
      const none = { ...looking, position, changes: read.changes, late: new Set<never>() }
      if (!read.isAll) return { ...none, strange: [], left: new Set() }
      const found: Differing[number][] = []
      for (const each of await differing(files, look))
        if (await mayRead(each.file.path)) found.push(each)
      if (found.length === 0) return { ...none, strange: [], left: new Set() }
      const before = await passedOver(instance, start, found)
      const changes = [...before, ...read.changes]
      const open = unexplained(found, changes)
      const isYoung = ({ file, now: is }: Differing[number]) =>
        !wasChanging(file) &&
        (is.kind === 'file'
          ? Math.abs(now() - is.stamp.modifiedMs) < SETTLE_MS
          : now() - waitedFrom < SETTLE_MS)
      const toTell = open.filter(({ file }) => file.onlyRecorded !== true)
      const isWaited = now() - waitedFrom >= SETTLE_MS || !toTell.some(isYoung)
      if (isWaited || signal.aborted) {
        const strange = isWaited ? toTell : toTell.filter(each => !isYoung(each))
        const left = pathsOf(open.filter(each => !strange.includes(each)))
        return { ...looking, position, changes, late: pathsOf(found), strange, left }
      }
      await pause(LOOK_AGAIN_MS, signal)
    }
  }

  return { startOf, settled }
}
