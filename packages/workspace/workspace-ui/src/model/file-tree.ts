import type { WorkspaceFileEntryBody } from '@omne-harness/workspace-protocol'
import type { AttachedPlace } from '../ports.ts'
import { Directory } from './directory.ts'
import { draftedPaths, movedPath, NO_DRAFTS, type DraftMarks, type Move } from './file-drafts.ts'
import type { FileReads } from './file-reads.ts'
import type { WatchedInstance } from './file-watch.ts'
import type { WatchInstance } from './shared-watch.ts'
import { Listeners } from './listeners.ts'
import type { TreeMemory } from './tree-memory.ts'

/** The files of one attached workspace, from the directory of it that is attached. */
export type FileRoot = Readonly<{
  key: string
  at: WatchedInstance
  path: string
  name: string
  main: boolean
  writable: boolean
  /** Why nothing of it can be read now; null when it can. */
  shut: string | null
}>

export const ROOT = '.'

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
  }))
}

export const pathBelow = (directory: string, name: string): string =>
  directory === ROOT ? name : `${directory}/${name}`

export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

export type DirectoryNote =
  | Readonly<{ kind: 'reading' | 'empty' | 'more' }>
  | Readonly<{ kind: 'not-read'; reason: string }>

export type TreeRow =
  | Readonly<{ kind: 'root'; root: FileRoot }>
  | Readonly<{ kind: 'entry'; root: FileRoot; path: string; entry: WorkspaceFileEntryBody }>
  /** The file is gone, and a draft of it is left. `name`: from the directory the row is in. */
  | Readonly<{ kind: 'left'; root: FileRoot; path: string; name: string }>
  | Readonly<{ kind: 'note'; directory: string; note: DirectoryNote }>
  | Readonly<{ kind: 'gone' }>

const GONE: TreeRow = { kind: 'gone' }
const APART = '\0'
const idOf = (root: Pick<FileRoot, 'key'>, path: string): string => root.key + APART + path
const noteId = (directory: string): string => directory + APART

const TOP = ''
const nothing = (): void => undefined

function noteOf({ view }: Directory): DirectoryNote | null {
  const { entries, more, standing } = view
  if (standing.kind === 'not-read') return standing
  if (standing.kind === 'reading') return { kind: 'reading' }
  if (more) return { kind: 'more' }
  return entries.length === 0 ? { kind: 'empty' } : null
}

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
  private readonly behindOf = new Map<string, string>()
  private readonly reads: FileReads
  private readonly memory: TreeMemory
  private readonly drafts: DraftMarks

  constructor(
    reads: FileReads,
    memory: TreeMemory,
    roots: readonly FileRoot[],
    drafts: DraftMarks = NO_DRAFTS,
  ) {
    this.reads = reads
    this.memory = memory
    this.drafts = drafts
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

  watch(watch: WatchInstance, moved: (root: FileRoot, move: Move) => void = nothing): () => void {
    const usable = this.roots.filter(root => root.shut === null)
    const stops = usable.map(root =>
      watch(root.at, {
        heard: change => {
          for (const move of change?.moved ?? []) {
            this.follow(root, move)
            moved(root, move)
          }
          this.readAgain(root)
        },
        behind: why => this.fellBehind(root, why),
      }),
    )
    for (const root of usable) this.readAgain(root)
    stops.push(this.drafts.watch(() => this.showAll()))
    return () => {
      for (const stop of stops) stop()
    }
  }

  /** Why what is seen may be old, or null. */
  get behind(): string | null {
    return this.behindOf.size === 0 ? null : [...new Set(this.behindOf.values())].join('')
  }

  expand(ids: readonly string[]): void {
    this.stand(ids)
    for (const root of this.roots) {
      const start = idOf(root, '')
      const expanded = ids
        .filter(id => id.startsWith(start) && id !== idOf(root, root.path))
        .map(id => id.slice(start.length))
      this.memory.write(root.key, { expanded })
    }
    this.readInSight()
    this.told.tell()
  }

  reveal(root: FileRoot, path: string): string {
    const parts = path === ROOT ? [] : path.split('/')
    const way = parts.map((_, index) => idOf(root, parts.slice(0, index + 1).join('/')))
    this.expand([...new Set([...this.open, ...way])])
    return idOf(root, path)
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

  readMore(directory: string): void {
    this.opened.get(directory)?.directory.readMore()
  }

  retry(directory: string): void {
    this.opened.get(directory)?.directory.retry()
  }

  private fellBehind(root: FileRoot, why: string | null): void {
    if (why === null) this.behindOf.delete(root.key)
    else this.behindOf.set(root.key, why)
    this.told.tell()
  }

  /** A directory that stood open stands open where it went. */
  private follow(root: FileRoot, move: Move): void {
    const start = idOf(root, '')
    this.stand(
      this.expanded.map(id => {
        const to = id.startsWith(start) ? movedPath(id.slice(start.length), move) : null
        return to === null ? id : idOf(root, to)
      }),
    )
  }

  private showAll(): void {
    for (const id of this.opened.keys()) this.show(id)
    this.told.tell()
  }

  /** What is out of sight is not read again: it is read anew when it is seen. */
  private readAgain(root: FileRoot): void {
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
    this.readInSight()
    this.told.tell()
  }

  private show(id: string): void {
    const opened = this.opened.get(id)
    if (opened === undefined) return
    const { root, path, directory } = opened
    const now = directory.view.entries.map(entry => {
      const below = pathBelow(path, entry.name)
      const child = idOf(root, below)
      this.rows.set(child, { kind: 'entry', root, path: below, entry })
      return child
    })
    now.push(...this.left(id, opened))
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

  /** Files under this directory that only a draft is left of: they stand where their way ends. */
  private left(id: string, { root, path, directory }: Opened): readonly string[] {
    const { entries, more, standing } = directory.view
    if (more || standing.kind !== 'read') return []
    const start = pathBelow(path, '')
    const kinds = new Map(entries.map(({ name, kind }) => [name, kind]))
    return draftedPaths(this.drafts, root.at)
      .filter(file => file.startsWith(start))
      .flatMap(file => {
        const name = file.slice(start.length)
        const [first = '', ...rest] = name.split('/')
        const kind = kinds.get(first)
        const isThere = rest.length === 0 ? kind !== undefined : kind === 'directory'
        if (isThere) return []
        const child = `${id}${APART}${APART}${name}`
        this.rows.set(child, { kind: 'left', root, path: file, name })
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
