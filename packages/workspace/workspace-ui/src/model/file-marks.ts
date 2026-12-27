import type { FileAt } from './file-reads.ts'
import type { TextStore } from './tree-memory.ts'

const KEY = 'omne.workspace.file-marks'
const FILES_SEEN = 500
const FILES_KEPT = 200

type Kept = ReadonlyMap<string, string>

/** One tenant is one person here. */
const keyOf = ({ at: { tenant, workspace, instance }, path }: FileAt): string =>
  JSON.stringify([tenant, workspace, instance, path])

function kept(store: TextStore): Kept {
  const read: unknown = JSON.parse(store.getItem(KEY) ?? '[]')
  return new Map(
    Array.isArray(read)
      ? read.filter(
          (each): each is [string, string] =>
            Array.isArray(each) && typeof each[0] === 'string' && typeof each[1] === 'string',
        )
      : [],
  )
}

/** The mark each file had when it was last seen at its path. Of a file with a draft it is kept on this device, so that
 * the draft finds its file again after the app was closed. */
export class FileMarks {
  readonly #store: (() => TextStore) | undefined
  readonly #seen = new Map<string, string>()
  readonly #written = new Map<string, string>()

  constructor(store?: () => TextStore) {
    this.#store = store
  }

  of(file: FileAt): string | null {
    return this.#seen.get(keyOf(file)) ?? this.#stored(kept)?.get(keyOf(file)) ?? null
  }

  saw(file: FileAt, mark: string | null): void {
    if (mark === null) return
    this.#seen.delete(keyOf(file))
    this.#seen.set(keyOf(file), mark)
    const [oldest] = this.#seen.keys()
    if (this.#seen.size > FILES_SEEN && oldest !== undefined) this.#seen.delete(oldest)
  }

  forget(file: FileAt): void {
    this.#seen.delete(keyOf(file))
    this.#written.delete(keyOf(file))
    this.#stored(store => {
      const others = [...kept(store)].filter(([key]) => key !== keyOf(file))
      store.setItem(KEY, JSON.stringify(others))
    })
  }

  keep(file: FileAt): void {
    const mark = this.#seen.get(keyOf(file))
    if (mark === undefined || this.#written.get(keyOf(file)) === mark) return
    this.#written.set(keyOf(file), mark)
    this.#stored(store => {
      const others = [...kept(store)].filter(([key]) => key !== keyOf(file))
      const all = [...others, [keyOf(file), mark]].slice(-FILES_KEPT)
      store.setItem(KEY, JSON.stringify(all))
    })
  }

  /** Whether what has this mark now is not what was seen there last. */
  isOther(file: FileAt, mark: string | null): boolean {
    const known = this.of(file)
    return mark !== null && known !== null && mark !== known
  }

  #stored<T>(use: (store: TextStore) => T): T | undefined {
    try {
      return this.#store === undefined ? undefined : use(this.#store())
    } catch {
      return undefined
    }
  }
}
