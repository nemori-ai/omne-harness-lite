import type { WorkspaceFileEntryBody } from '@omne-harness/workspace-protocol'
import type { AttachedPlace } from '../ports.ts'
import { Directory } from './directory.ts'
import { movedTo, type Move } from './change-names.ts'
import type { DraftKeeping } from './draft-keeping.ts'
import { draftsIn, NO_DRAFTS, type DraftMarks } from './file-drafts.ts'
import { directoryOf, pathBelow, ROOT, stepTo } from './file-identity.ts'
import type { FileAt, FileReads } from './file-reads.ts'
import type { FreshMarks } from './fresh-marks.ts'
import { letGoneGo } from './gone-files.ts'
import type { WatchedInstance } from './file-watch.ts'
import type { WatchInstance } from './shared-watch.ts'
import { Listeners } from './listeners.ts'
import type { TreeMemory } from './tree-memory.ts'

export type FileRoot = Readonly<{
  key: string
  at: WatchedInstance
  path: string
  name: string
  main: boolean
  writable: boolean
  /** Why nothing of it can be read now; null when it can. `was`: where it was then, when that is known. */
  shut: string | null
  was: string | null
}>

export function rootsOf(
  tenant: WatchedInstance['tenant'],
  places: readonly AttachedPlace[],
): readonly FileRoot[] {
  return places.map(({ workspace, instance, subdirectory, name, writable, standing }, index) => ({
    key: JSON.stringify([tenant, workspace, instance, subdirectory]),
    at: { tenant, workspace, instance },
    path: subdirectory ?? ROOT,
    name,
    main: index === 0,
    writable,
    shut: standing.kind === 'usable' ? null : standing.reason,
    was: standing.kind === 'usable' ? null : (standing.path ?? null),
  }))
}

export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

export type DirectoryNote =
  | Readonly<{ kind: 'reading' | 'empty' | 'more' }>
  | Readonly<{ kind: 'not-read'; reason: string }>

export type TreeRow =
  | Readonly<{ kind: 'root'; root: FileRoot }>
  | Readonly<{ kind: 'entry'; root: FileRoot; path: string; entry: WorkspaceFileEntryBody }>
  /** The file is gone, and a draft of it is left. `name`: from its directory. `isTaken`: another file has its path. */
  | Readonly<{
      kind: 'left'
      root: FileRoot
      path: string
      name: string
      apart: string | null
      isTaken: boolean
    }>
  | Readonly<{ kind: 'making'; root: FileRoot; path: string }>
  | Readonly<{ kind: 'note'; directory: string; note: DirectoryNote }>
  | Readonly<{ kind: 'gone' }>

const GONE: TreeRow = { kind: 'gone' }
const APART = '\0'
const idOf = (root: Pick<FileRoot, 'key'>, path: string): string => root.key + APART + path
const noteId = (directory: string): string => directory + APART
const makingId = (directory: string): string => directory + APART + APART

const TOP = ''

function noteOf({ view }: Directory): DirectoryNote | null {
  const { entries, more, standing } = view
  if (standing.kind === 'not-read') return standing
  if (standing.kind === 'reading') return { kind: 'reading' }
  if (more) return { kind: 'more' }
  return entries.length === 0 ? { kind: 'empty' } : null
}

export type FreshMark = Readonly<{ file: FileAt; position: number }>

export type FileTreeGiven = Readonly<{
  reads: FileReads
  memory: TreeMemory
  fresh: FreshMarks
  drafts?: DraftMarks
  keeping?: Pick<DraftKeeping, 'readThrough'>
}>

type Opened = Readonly<{ root: FileRoot; path: string; directory: Directory }>

/** The tree of the attached workspaces: it reads the directories that stand open and are in sight of their parents. */
export class FileTree {
  readonly told = new Listeners()
  readonly roots: readonly FileRoot[]
  /** The one root is not a row of its own: its files stand at the first level. */
  readonly top: string
  private readonly opened = new Map<string, Opened>()
  private readonly rows = new Map<string, TreeRow>()
  private readonly children = new Map<string, readonly string[]>()
  private open: ReadonlySet<string> = new Set()
  expanded: string[] = []
  private making: string | null = null
  private readonly behindOf = new Map<string, string>()
  private readonly reads: FileReads
  private readonly memory: TreeMemory
  private readonly fresh: FreshMarks
  private readonly drafts: DraftMarks
  private readonly keeping: FileTreeGiven['keeping']

  constructor(
    { reads, memory, fresh, drafts = NO_DRAFTS, keeping }: FileTreeGiven,
    roots: readonly FileRoot[],
  ) {
    this.reads = reads
    this.memory = memory
    this.fresh = fresh
    this.drafts = drafts
    this.keeping = keeping
    this.roots = roots
    const [only] = roots
    this.top = roots.length === 1 && only !== undefined ? idOf(only, only.path) : TOP
    this.stand(
      roots.flatMap(root => [
        idOf(root, root.path),
        ...memory.read(root.key).expanded.map(path => idOf(root, path)),
      ]),
    )
    for (const root of roots) this.rows.set(idOf(root, root.path), { kind: 'root', root })
    this.children.set(
      TOP,
      roots.map(root => idOf(root, root.path)),
    )
  }

  watch(watch: WatchInstance): () => void {
    const usable = this.roots.filter(root => root.shut === null)
    const stops = usable.map(root =>
      watch(root.at, {
        heard: change => {
          for (const move of change?.moved ?? []) this.follow(root, move)
          this.readAgain(root)
        },
        behind: why => this.fellBehind(root, why),
      }),
    )
    for (const root of usable) this.readAgain(root)
    stops.push(
      this.drafts.watch(() => this.showAll()),
      this.fresh.told.subscribe(() => this.told.tell()),
    )
    return () => {
      for (const stop of stops) stop()
    }
  }

  get behind(): string | null {
    return this.behindOf.size === 0 ? null : [...new Set(this.behindOf.values())].join('')
  }

  expand(ids: readonly string[]): void {
    const opened = ids.filter(id => !this.open.has(id))
    this.stand(ids)
    for (const root of this.roots) {
      const start = idOf(root, '')
      const expanded = ids
        .filter(id => id.startsWith(start) && id !== idOf(root, root.path))
        .map(id => id.slice(start.length))
      this.memory.write(root.key, { expanded })
    }
    this.readInSight()
    this.lookInto(opened)
    this.told.tell()
  }

  reveal(root: FileRoot, path: string): string {
    const parts = path === ROOT ? [] : path.split('/')
    const way = parts.map((_, index) => idOf(root, parts.slice(0, index + 1).join('/')))
    this.expand([...new Set([...this.open, idOf(root, root.path), ...way])])
    return idOf(root, path)
  }

  readTowards(id: string): void {
    const root = this.roots.find(each => id.startsWith(idOf(each, '')))
    if (root === undefined) return
    const nearest = this.standsAt(root, id.slice(idOf(root, '').length))
    if (nearest !== null && nearest !== id) this.readMore(nearest)
  }

  makeIn(root: FileRoot, path: string): string {
    this.makeNowhere()
    const id = idOf(root, path)
    this.making = id
    this.expand([...new Set([...this.open, id])])
    this.show(id)
    this.told.tell()
    return makingId(id)
  }

  makeNowhere(): void {
    const was = this.making
    if (was === null) return
    this.making = null
    this.show(was)
    this.told.tell()
  }

  nextWithout(root: FileRoot, path: string): string {
    const above = idOf(root, directoryOf(path))
    const among = this.below(above).filter(id => this.row(id).kind === 'entry')
    const at = among.indexOf(idOf(root, path))
    return among[at + 1] ?? among[at - 1] ?? above
  }

  idOf(root: FileRoot, path: string): string {
    return idOf(root, path)
  }

  placeOf(id: string): Readonly<{ root: FileRoot; path: string }> | null {
    const row = this.row(id)
    if (row.kind === 'root') return { root: row.root, path: row.root.path }
    return row.kind === 'entry' ? row : null
  }

  row(id: string): TreeRow {
    return this.rows.get(id) ?? GONE
  }

  below(id: string): readonly string[] {
    return this.children.get(id) ?? []
  }

  /** The directories of a root that stand open and are in sight. */
  openDirectories(root: FileRoot): readonly string[] {
    return [...this.inSight()].flatMap(id => {
      const at = this.placeOf(id)
      return at?.root === root ? [at.path] : []
    })
  }

  readMore(directory: string): void {
    this.opened.get(directory)?.directory.readMore()
  }

  retry(directory: string): void {
    this.opened.get(directory)?.directory.retry()
  }

  get hasGap(): boolean {
    return this.roots.some(({ at, shut }) => shut === null && this.fresh.hasGap(at))
  }

  putGapAway(): void {
    for (const { at, shut } of this.roots) if (shut === null) this.fresh.putGapAway(at)
  }

  /** The rows that stand for what others changed: a file where it is in sight, and else the nearest directory over it. */
  freshRows(): ReadonlyMap<string, FreshMark> {
    const rows = new Map<string, FreshMark>()
    for (const root of this.roots) {
      if (root.shut !== null) continue
      for (const [path, { position }] of this.fresh.of(root.at)) {
        const id = path.startsWith(pathBelow(root.path, '')) ? this.standsAt(root, path) : null
        if (id !== null && position >= (rows.get(id)?.position ?? 0))
          rows.set(id, { file: { at: root.at, path }, position })
      }
    }
    return rows
  }

  isNew({ file, position }: FreshMark): boolean {
    return this.fresh.isNew(file, position)
  }

  drawn({ file, position }: FreshMark): void {
    this.fresh.drawn(file, position)
  }

  private standsAt(root: FileRoot, path: string): string | null {
    let id = idOf(root, root.path)
    while (this.open.has(id) && id !== idOf(root, path)) {
      const next = idOf(root, stepTo(path, this.placeOf(id)?.path ?? ROOT))
      if (this.row(next).kind === 'gone')
        return this.opened.get(id)?.directory.isWhole === true ? null : id
      id = next
    }
    return id
  }

  private lookInto(opened: readonly string[]): void {
    for (const id of opened) {
      const row = this.row(id)
      if (row.kind === 'entry') this.fresh.seen({ at: row.root.at, path: row.path })
    }
  }

  private letGo(id: string): void {
    const opened = this.opened.get(id)
    if (opened?.directory.isWhole !== true) return
    const { reads, fresh } = this
    const names = opened.directory.view.entries.map(({ name }) => name)
    const read = { at: opened.root.at, path: opened.path, names }
    void letGoneGo({ reads, fresh }, read)
    void this.keeping?.readThrough(read)
  }

  private fellBehind(root: FileRoot, why: string | null): void {
    if (why === null) this.behindOf.delete(root.key)
    else this.behindOf.set(root.key, why)
    this.told.tell()
  }

  follow(root: FileRoot, move: Move): void {
    const start = idOf(root, '')
    this.stand(
      this.expanded.map(id => {
        const to = id.startsWith(start) ? movedTo(id.slice(start.length), move) : null
        return to === null ? id : idOf(root, to)
      }),
    )
  }

  private showAll(): void {
    for (const id of this.opened.keys()) this.show(id)
    this.told.tell()
  }

  /** What is out of sight is not read again: it is read anew when it is seen. */
  readAgain(root: FileRoot): void {
    void this.fresh.readOn(root.at)
    const seen = new Set(this.inSight())
    for (const [id, opened] of this.opened)
      if (opened.root === root) {
        if (seen.has(id)) opened.directory.readAgain()
        else this.forget(id)
      }
    this.readInSight()
  }

  private *inSight(): Generator<string> {
    const waiting = this.roots.flatMap(root => (root.shut === null ? [idOf(root, root.path)] : []))
    for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
      if (!this.open.has(id)) continue
      yield id
      for (const child of this.below(id)) {
        const row = this.row(child)
        if (row.kind === 'entry' && row.entry.kind === 'directory') waiting.push(child)
      }
    }
  }

  private readInSight(): void {
    for (const id of this.inSight()) {
      const row = this.row(id)
      if (this.opened.has(id) || (row.kind !== 'root' && row.kind !== 'entry')) continue
      const { root } = row
      const path = row.kind === 'root' ? root.path : row.path
      const directory = new Directory(
        after => this.reads.list({ at: root.at, path }, after),
        () => this.arrived(id),
      )
      this.opened.set(id, { root, path, directory })
      this.show(id)
      directory.readAgain()
    }
  }

  private arrived(id: string): void {
    this.show(id)
    this.letGo(id)
    this.readInSight()
    this.told.tell()
  }

  private show(id: string): void {
    const opened = this.opened.get(id)
    if (opened === undefined) return
    const { root, path, directory } = opened
    const entries = directory.view.entries.map(entry => {
      const below = pathBelow(path, entry.name)
      const child = idOf(root, below)
      this.rows.set(child, { kind: 'entry', root, path: below, entry })
      return child
    })
    if (this.making === id) this.rows.set(makingId(id), { kind: 'making', root, path })
    const now = [
      ...(this.making === id ? [makingId(id)] : []),
      ...entries,
      ...this.left(id, opened),
    ]
    const kept = new Set(now)
    const lost = this.below(id).filter(child => !kept.has(child))
    for (const child of lost) this.leave(child)
    if (!directory.view.more) this.noLongerOpen(lost)
    const note = noteOf(directory)
    if (note !== null) {
      this.rows.set(noteId(id), { kind: 'note', directory: id, note })
      now.push(noteId(id))
    }
    this.children.set(id, now)
  }

  private left(id: string, { root, path, directory }: Opened): readonly string[] {
    if (!directory.isWhole) return []
    const { entries } = directory.view
    const start = pathBelow(path, '')
    const kinds = new Map(entries.map(({ name, kind }) => [name, kind]))
    return draftsIn(this.drafts, root.at)
      .filter(draft => draft.path.startsWith(start))
      .flatMap(({ path: file, apart }) => {
        const name = file.slice(start.length)
        const [first = '', ...rest] = name.split('/')
        const kind = kinds.get(first)
        const isTaken = rest.length === 0 && kind !== undefined
        if (rest.length === 0 ? isTaken && apart === null : kind === 'directory') return []
        const child = [id, '', name, ...(apart === null ? [] : [apart])].join(APART)
        this.rows.set(child, { kind: 'left', root, path: file, name, apart, isTaken })
        return [child]
      })
  }

  private noLongerOpen(lost: readonly string[]): void {
    const gone = (id: string) =>
      lost.some(each => id === each || id.startsWith(pathBelow(each, '')))
    if (lost.length > 0 && this.expanded.some(gone))
      this.stand(this.expanded.filter(id => !gone(id)))
  }

  private stand(ids: readonly string[]): void {
    this.expanded = [...ids]
    this.open = new Set(ids)
  }

  private forget(id: string): void {
    this.opened.delete(id)
    for (const child of this.below(id)) this.leave(child)
    this.children.delete(id)
  }

  private leave(id: string): void {
    this.rows.delete(id)
    this.forget(id)
  }
}
