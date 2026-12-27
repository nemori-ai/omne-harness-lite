import { Listeners } from './listeners.ts'
import type { TextStore } from './tree-memory.ts'

export type FilesView = 'all' | 'changes'

const KEY = 'omne.workspace.files-view'
const SESSIONS_KEPT = 200

type Kept = readonly (readonly [string, FilesView])[]

const isKept = (each: unknown): each is Kept[number] =>
  Array.isArray(each) && typeof each[0] === 'string' && (each[1] === 'all' || each[1] === 'changes')

function remembered(store: () => TextStore): Kept {
  try {
    const read: unknown = JSON.parse(store().getItem(KEY) ?? '[]')
    return Array.isArray(read) ? read.filter(isKept) : []
  } catch {
    return []
  }
}

/** Which of the two a person chose above the files, by session. Without a store it is known as long as the page. */
export class FilesViewChoice {
  readonly told = new Listeners()
  private readonly chosen: Map<string, FilesView>
  private readonly store: (() => TextStore) | undefined

  constructor(store?: () => TextStore) {
    this.store = store
    this.chosen = new Map(store === undefined ? [] : remembered(store))
  }

  of(session: string): FilesView | null {
    return this.chosen.get(session) ?? null
  }

  choose(session: string, view: FilesView): void {
    this.chosen.delete(session)
    this.chosen.set(session, view)
    this.told.tell()
    const [oldest] = this.chosen.keys()
    if (this.chosen.size > SESSIONS_KEPT && oldest !== undefined) this.chosen.delete(oldest)
    try {
      this.store?.().setItem(KEY, JSON.stringify([...this.chosen]))
    } catch {
      return
    }
  }
}
