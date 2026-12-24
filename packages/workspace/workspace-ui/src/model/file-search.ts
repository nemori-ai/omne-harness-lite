import type { FilePosition, FileReads, FoundPage, Skipped } from './file-reads.ts'
import { nameOf, type FileRoot } from './file-tree.ts'
import { Listeners } from './listeners.ts'
import type { WatchInstance } from './shared-watch.ts'

export type FoundLine = Readonly<{ number: number; excerpt: string }>
export type FoundFile = Readonly<{
  root: FileRoot
  path: string
  kind: 'file' | 'directory' | 'link'
  lines: readonly FoundLine[]
}>

/** `by`: whose names could not be looked through, or whose content, or neither could. */
export type NotFound = Readonly<{ name: string; by: By | 'both'; reason: string }>

export type Found = Readonly<{
  query: string
  everything: boolean
  /** Whose name has what was asked, and in whose content it is. */
  names: readonly FoundFile[]
  contents: readonly FoundFile[]
  looking: boolean
  more: boolean
  failures: readonly NotFound[]
  skipped: readonly Skipped[]
}>

const PAGE = 100
export const NOTHING_ASKED: Found = {
  query: '',
  everything: false,
  names: [],
  contents: [],
  looking: false,
  more: false,
  failures: [],
  skipped: [],
}

type By = 'name' | 'text'
type Standing = 'looking' | 'waiting' | 'done' | Readonly<{ reason: string }>

/** One root looked through by one of the two: names, or content. */
type Vein = {
  readonly root: FileRoot
  readonly by: By
  files: FoundFile[]
  after: FilePosition | null
  standing: Standing
  /** The server was heard of since the page that is waited for was asked. */
  heard: boolean
  skipped: readonly Skipped[]
}

/** Names that begin with what was asked stand before those that only have it somewhere. */
const beginsFirst = (hits: FoundPage['hits'], asked: string): FoundPage['hits'] => {
  const start = asked.toLowerCase()
  const begins = ({ path }: { path: string }) => nameOf(path).toLowerCase().startsWith(start)
  return [...hits.filter(begins), ...hits.filter(hit => !begins(hit))]
}

function add(vein: Vein, hits: FoundPage['hits']): void {
  for (const { path, kind, line } of hits) {
    const last = vein.files.at(-1)
    if (line !== null && last?.path === path)
      vein.files[vein.files.length - 1] = { ...last, lines: [...last.lines, line] }
    else vein.files.push({ root: vein.root, path, kind, lines: line === null ? [] : [line] })
  }
}

function skippedIn(veins: readonly Vein[]): readonly Skipped[] {
  const counts = new Map<string, number>()
  for (const { by, skipped } of veins)
    if (by === 'text')
      for (const { why, count } of skipped) counts.set(why, (counts.get(why) ?? 0) + count)
  return [...counts].map(([why, count]) => ({ why, count }))
}

function failuresIn(veinsOfOne: readonly Vein[]): readonly NotFound[] {
  const failures = veinsOfOne.flatMap(({ root: { name }, by, standing }) =>
    typeof standing === 'object' ? [{ name, by, reason: standing.reason }] : [],
  )
  const [one, other] = failures
  return one !== undefined && one.reason === other?.reason ? [{ ...one, by: 'both' }] : failures
}

/** Looks for names and for content in every root at once, a page at a time. A new question ends the one before. */
export class FileSearch {
  readonly told = new Listeners()
  found: Found = NOTHING_ASKED
  private veins: readonly Vein[] = []
  private stop = new AbortController()
  private readonly reads: FileReads
  private readonly roots: readonly FileRoot[]

  constructor(reads: FileReads, roots: readonly FileRoot[]) {
    this.reads = reads
    this.roots = roots.filter(root => root.shut === null)
  }

  ask(asked: string, everything = false): void {
    const query = asked.trim()
    if (query === this.found.query && everything === this.found.everything) return
    this.stop.abort()
    this.stop = new AbortController()
    this.veins =
      query === ''
        ? []
        : this.roots.flatMap(root =>
            (['name', 'text'] as const).map(by => ({
              root,
              by,
              files: [],
              after: null,
              standing: 'waiting' as const,
              heard: false,
              skipped: [],
            })),
          )
    this.found = { ...NOTHING_ASKED, query, everything }
    this.goOn()
  }

  readMore(): void {
    if (!this.found.looking && this.found.more) this.goOn()
  }

  /** What could not be looked through is looked through again each time the server is heard of. */
  watch(watch: WatchInstance): () => void {
    const stops = this.roots.map(root =>
      watch(root.at, { heard: () => this.tryAgain(root), behind: () => undefined }),
    )
    for (const root of this.roots) this.tryAgain(root)
    return () => {
      for (const stop of stops) stop()
    }
  }

  private tryAgain(root: FileRoot): void {
    const veins = this.veins.filter(vein => vein.root === root)
    for (const vein of veins) if (vein.standing === 'looking') vein.heard = true
    const failed = veins.filter(vein => typeof vein.standing === 'object')
    if (failed.length === 0) return
    for (const vein of failed) void this.dig(vein)
    this.show()
  }

  private goOn(): void {
    for (const vein of this.veins) if (vein.standing === 'waiting') void this.dig(vein)
    this.show()
  }

  /** Until a page is full or all was looked through: the server stops sooner when it takes long. */
  private async dig(vein: Vein): Promise<void> {
    const { signal } = this.stop
    const { query, everything } = this.found
    const pattern =
      vein.by === 'name'
        ? { by: 'name' as const, name: query }
        : { by: 'text' as const, text: query }
    vein.standing = 'looking'
    for (let count = 0; vein.standing === 'looking'; this.show()) {
      const asked = { pattern, everything, after: vein.after, limit: PAGE }
      const file = { at: vein.root.at, path: vein.root.path }
      vein.heard = false
      const page = await this.reads.find(file, asked, signal)
      if (signal.aborted) return
      if (page.kind !== 'read') {
        if (vein.heard) continue
        vein.standing = { reason: page.kind === 'gone' ? '这个目录已经不在了' : page.reason }
        continue
      }
      const { hits, next, skipped } = page.value
      add(vein, vein.by === 'name' ? beginsFirst(hits, query) : hits)
      count += hits.length
      vein.skipped = [...vein.skipped, ...skipped]
      vein.after = next
      vein.standing = next === null ? 'done' : count >= PAGE ? 'waiting' : 'looking'
    }
  }

  private show(): void {
    const { veins } = this
    const of = (by: By) => veins.filter(vein => vein.by === by).flatMap(vein => vein.files)
    this.found = {
      ...this.found,
      names: of('name'),
      contents: of('text'),
      looking: veins.some(vein => vein.standing === 'looking'),
      more: veins.some(vein => vein.standing === 'waiting'),
      failures: this.roots.flatMap(root => failuresIn(veins.filter(vein => vein.root === root))),
      skipped: skippedIn(veins),
    }
    this.told.tell()
  }
}
