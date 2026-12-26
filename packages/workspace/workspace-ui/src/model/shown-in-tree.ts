import type { FileAt } from './file-reads.ts'
import { Listeners } from './listeners.ts'

/** What a person asked to be shown in the tree of a session, until a tree that has it takes it. */
export class ShownInTree {
  readonly told = new Listeners()
  readonly #asked = new Map<string, FileAt>()

  ask(session: string, file: FileAt): void {
    this.#asked.set(session, file)
    this.told.tell()
  }

  take(session: string): FileAt | null {
    const file = this.#asked.get(session) ?? null
    this.#asked.delete(session)
    return file
  }
}
