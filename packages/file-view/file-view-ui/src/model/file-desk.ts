import { mostWritesOf } from '@omne-harness/file-view-contract'
import type { DeviceDrafts } from './device-drafts.ts'
import { DraftShelf } from './draft-shelf.ts'

/** A file somewhere on the screen that can be saved. */
export type SavableFile = Readonly<{ isInSight: () => boolean; save: () => void }>

/** What the files shown in one window have in common. */
export class FileDesk {
  readonly drafts: DraftShelf
  /** How often one press of save may write anew while others keep changing the file. */
  readonly mostWrites: () => number
  readonly #savable = new Set<SavableFile>()

  constructor({
    drafts,
    mostWrites = () => mostWritesOf(undefined),
  }: Readonly<{
    drafts?: DeviceDrafts | undefined
    mostWrites?: (() => number) | undefined
  }> = {}) {
    this.drafts = new DraftShelf(drafts)
    this.mostWrites = mostWrites
  }

  place(file: SavableFile): () => void {
    this.#savable.add(file)
    return () => this.#savable.delete(file)
  }

  /** The one put there last, of those in sight. */
  inSight(): SavableFile | undefined {
    return [...this.#savable].findLast(file => file.isInSight())
  }
}
