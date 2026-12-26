import type { Access } from '@omne-harness/legal-identity'
import type { LineChange } from '@omne-harness/line-changes'
import {
  CHANGE_BOUNDS,
  type ChangedFile,
  type ContentsAnswer,
  type ContentVersion,
  type FileFound,
  type FileStamp,
  type InstanceAt,
  type RelativePath,
  type TouchedHere,
  type Unheard,
  type UnheardAsked,
  type UnheardChange,
  type UnheardFile,
  type WorkspaceContents,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import { carriedLines } from './carried-lines.ts'
import { tenantText, unavailable } from './gate.ts'
import { INSTANCE_REPLACED, rootOf, type Root } from './instance-place.ts'
import type { WorkspaceStore } from './store.ts'
import type { ChangeRecord } from './txn.ts'

export type UnheardDependencies<P> = Readonly<{
  instances: Pick<WorkspaceInstances<P>, 'verify'>
  store: Pick<WorkspaceStore, 'changes' | 'changesFrom'>
  contents: Pick<WorkspaceContents, 'look' | 'read'>
  now: () => number
  after: (ms: number, run: () => void) => () => void
}>

/** A file is written before its change is on record: one so young may still be told of by a record. */
const SETTLE_MS = 1_000
const LOOK_AGAIN_MS = 100
const PAGES_AT_ONCE = 20
const LOOKS_AT_ONCE = 16
const NAMED_BESIDES = 3

type Now =
  | Readonly<{ kind: 'file'; stamp: FileStamp; version: ContentVersion | null }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'untold' }>

type Read = Readonly<{ changes: readonly ChangeRecord[]; position: number; isAll: boolean }>

class NotRead extends Error {}
class Replaced extends Error {}

const isSame = (left: FileStamp | null, right: FileStamp): boolean =>
  left !== null &&
  left.sizeBytes === right.sizeBytes &&
  Math.floor(left.modifiedMs) === Math.floor(right.modifiedMs)

const isIn = (path: string, directory: string): boolean =>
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

/** The change of a record that touches what the reader knows, with the name each such file had before it. */
type Met = Readonly<{ file: ChangedFile; known: TouchedHere }>

function metIn(change: ChangeRecord, tracked: Map<RelativePath, TouchedHere>): readonly Met[] {
  const isLater = ({ sinceMs }: TouchedHere) => change.atMs >= sinceMs
  return change.files.flatMap((file): Met[] => {
    const place = file.kind === 'moved' ? file.from : file.path
    const of = [...tracked].filter(([path]) =>
      file.kind === 'written' ? path === place : isIn(path, place),
    )
    if (file.kind === 'moved')
      for (const [path, known] of of) {
        const to = `${file.path}${path.slice(place.length)}` as RelativePath
        // The reader knows of its own move already, and how the file was after it.
        if (tracked.has(to)) continue
        tracked.delete(path)
        tracked.set(to, known)
      }
    const known = of.map(([, each]) => each).find(isLater)
    return known === undefined ? [] : [{ file, known }]
  })
}

/** It was told already, when the file was found so and no record said who did it. */
const isToldAlready = ({ file, known }: Met, { atMs }: ChangeRecord): boolean =>
  known.isCompared &&
  atMs <= known.knownMs &&
  (file.kind === 'written' ? file.after === known.version : file.kind === 'removed' && known.isGone)

const leavesIt = (file: ChangedFile, path: string, version: ContentVersion | null): boolean =>
  file.kind === 'written' ? file.path === path && file.after === version : version === null

/** The lines of one written file as they are now; null when a step between is not on record. */
function linesNow(
  { path, after, lines }: Extract<ChangedFile, { kind: 'written' }>,
  later: readonly ChangeRecord[],
  now: ContentVersion | null,
): readonly LineChange[] | null {
  if (lines === null || lines.more > 0) return null
  const steps: (readonly LineChange[])[] = []
  let [place, version] = [path, after]
  for (const file of later.flatMap(({ files }) => files)) {
    if (file.kind === 'moved' && file.from === place) place = file.path
    if (file.kind !== 'written' || file.path !== place) continue
    if (file.before !== version || file.lines === null || file.lines.more > 0) return null
    steps.push(file.lines.places)
    version = file.after
  }
  return version === null || version !== now ? null : carriedLines(lines.places, steps)
}

const compared = (path: RelativePath, now: Now): UnheardChange => ({
  id: `found:${path}:${now.kind === 'file' ? (now.version ?? now.stamp.modifiedMs) : 'absent'}`,
  by: { kind: 'unknown' },
  files: [{ path, how: now.kind === 'absent' ? 'removed' : 'changed', from: null, lines: null }],
  besides: { count: 0, first: [] },
})

export function createUnheard<P>(deps: UnheardDependencies<P>) {
  const { instances, store, contents, now } = deps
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
      const found = valueOf(await contents.look({ ...root, path }))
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

  /** Touched files that are not as they were known, with how they are. */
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

  /** Those no record tells of, once it had time to; `read` is as far as that was waited for. */
  async function settled(
    { instance, start, files, root, signal }: Asking,
  ): Promise<Readonly<{ read: Read; look: ReturnType<typeof lookAt>; strange: Differing }>> {
    const known = new Map(files.map(file => [file.path, file]))
    const waitedFrom = now()
    for (;;) {
      const look = lookAt(root, known)
      const read = await readFrom(instance, start)
      if (!read.isAll) return { read, look, strange: [] }
      let strange = unexplained(await differing(files, look), read.changes)
      if (strange.length > 0) {
        const from = await startOf(instance, Math.min(...strange.map(changedAtLeast)))
        if (from < start) strange = unexplained(strange, (await readFrom(instance, from)).changes)
      }
      const isYoung = strange.some(({ now: is }) =>
        is.kind === 'file'
          ? Math.abs(now() - is.stamp.modifiedMs) < SETTLE_MS
          : now() - waitedFrom < SETTLE_MS,
      )
      if (!isYoung || signal.aborted || now() - waitedFrom >= SETTLE_MS)
        return { read, look, strange }
      await pause(LOOK_AGAIN_MS, signal)
    }
  }

  async function changesFor(
    { reader, files, mayRead }: UnheardAsked,
    tenant: string,
    changes: readonly ChangeRecord[],
    look: (path: RelativePath) => Promise<Now>,
  ): Promise<readonly UnheardChange[]> {
    const tracked = new Map(files.map(file => [file.path, file]))
    const told: UnheardChange[] = []
    for (const [at, change] of changes.entries()) {
      const isOwn = change.tenant === tenant && change.by.reference === reader
      const met = metIn(change, tracked).filter(each => !isToldAlready(each, change))
      if (isOwn || met.length === 0) continue
      const of: UnheardFile[] = []
      for (const { file } of met) {
        const from = file.kind === 'moved' ? file.from : null
        if (!(await mayRead(file.path)) || (from !== null && !(await mayRead(from)))) continue
        if (file.kind !== 'written') {
          of.push({ path: file.path, how: file.kind, from, lines: null })
          continue
        }
        const is = await look(file.path)
        const version = is.kind === 'file' ? is.version : null
        const lines = linesNow(file, changes.slice(at + 1), version)
        of.push({ path: file.path, how: 'changed', from, lines })
      }
      if (of.length === 0) continue
      const others = change.files.filter(file => !met.some(each => each.file === file))
      const first: RelativePath[] = []
      for (const { path } of others.slice(0, CHANGE_BOUNDS.page))
        if (first.length < NAMED_BESIDES && (await mayRead(path))) first.push(path)
      told.push({
        id: change.id,
        by:
          change.tenant === tenant
            ? { kind: 'named', ...change.by }
            : { kind: 'another-participant' },
        files: of,
        besides: { count: first.length === 0 ? 0 : others.length, first },
      })
    }
    return told
  }

  async function ask(access: Access<P>, at: InstanceAt, asked: UnheardAsked): Promise<Unheard> {
    const place = await rootOf(instances, access, at)
    if (place.kind !== 'root') return place
    const tenant = tenantText(access)
    if (tenant === null) return { kind: 'not-permitted' }
    const { files, signal, mayRead } = asked
    const { instance } = at
    const start =
      asked.after ?? (await startOf(instance, Math.min(...files.map(({ sinceMs }) => sinceMs))))
    const { read, look, strange } = await settled({
      instance,
      start,
      files,
      root: place.root,
      signal,
    })
    const changes = [...(await changesFor(asked, tenant, read.changes, look))]
    const isCompared = new Set<RelativePath>()
    for (const { file, now: is } of strange)
      if (await mayRead(file.path)) {
        changes.push(compared(file.path, is))
        isCompared.add(file.path)
      }
    const told = new Set(
      changes.flatMap(change => change.files.flatMap(({ path, from }) => [path, from ?? path])),
    )
    const found: FileFound[] = []
    for (const { path } of files.filter(file => [...told].some(each => isIn(file.path, each)))) {
      const is = await look(path)
      if (is.kind === 'untold') continue
      const [version, stamp] = is.kind === 'file' ? [is.version, is.stamp] : [null, null]
      found.push({ path, version, stamp, isCompared: isCompared.has(path) })
    }
    return { kind: 'read', position: read.position, changes, found }
  }

  return async (access: Access<P>, at: InstanceAt, asked: UnheardAsked): Promise<Unheard> => {
    if (asked.files.length === 0)
      return { kind: 'read', position: asked.after ?? 0, changes: [], found: [] }
    try {
      return await ask(access, at, asked)
    } catch (error) {
      if (error instanceof Replaced) return INSTANCE_REPLACED
      return unavailable(error instanceof NotRead ? error.message : 'contents')
    }
  }
}

type Asking = Readonly<{
  instance: string
  start: number
  files: readonly TouchedHere[]
  root: Root
  signal: AbortSignal
}>

const changedAtLeast = ({
  file,
  now,
}: Readonly<{ file: TouchedHere; now: Now }>): number =>
  now.kind === 'file' ? now.stamp.modifiedMs - SETTLE_MS : file.knownMs
