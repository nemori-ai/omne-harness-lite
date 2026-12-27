import type { FileAt, FileReads } from './file-reads.ts'
import type { FileTrails } from './file-trails.ts'

/** `lost`: it is nowhere. `not-known`: it could not be looked for, or not everywhere. */
export type Followed = 'moved' | 'lost' | 'not-known'

/** Follows files that left their path when no record tells where to: a command moved them, or another program. Whoever
 * goes by the trails hears of what is found. */
export class FileSeeking {
  readonly #reads: Pick<FileReads, 'look' | 'seek'>
  readonly #trails: Pick<FileTrails, 'found'>
  #last: Promise<unknown> = Promise.resolve()

  constructor(reads: Pick<FileReads, 'look' | 'seek'>, trails: Pick<FileTrails, 'found'>) {
    this.#reads = reads
    this.#trails = trails
  }

  /** One at a time: each may read many directories. `isMissing` is asked again when its turn comes and once it was found:
   * the record may have told of it meanwhile. */
  follow(file: FileAt, mark: string | null, isMissing: () => boolean): Promise<Followed> {
    const mine = this.#last.then(() => (isMissing() ? this.#seek(file, mark, isMissing) : 'moved'))
    this.#last = mine
    return mine
  }

  /** Whether another file had the name when the record told of it, and nobody can tell where the file itself is. */
  async isMisled(told: FileAt, mark: string | null, isThere: () => boolean): Promise<boolean> {
    if (mark === null) return false
    const look = await this.#reads.look(told)
    const there = look.kind === 'read' && look.value.kind === 'file' ? look.value.mark : undefined
    if (there === undefined || there === mark) return false
    await this.follow(told, mark, isThere)
    return isThere()
  }

  async #seek(file: FileAt, mark: string | null, isMissing: () => boolean): Promise<Followed> {
    if (mark === null) return 'not-known'
    const answer = await this.#reads.seek(file, mark)
    if (answer.kind !== 'read') return 'not-known'
    const { path, isWhole } = answer.value
    if (path === null) return isWhole ? 'lost' : 'not-known'
    if (path !== file.path && isMissing())
      this.#trails.found(file.at, { from: file.path, to: path })
    return 'moved'
  }
}
