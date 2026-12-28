import { mostWritesOf } from '@omne-harness/file-view-contract'
import { draftsOf, type DeviceDrafts } from './device-drafts.ts'
import { DraftShelf, type DraftMarks } from './draft-shelf.ts'
import { Picks, type DeviceText } from './picks.ts'
import { Sights } from './sights.ts'

/** A file somewhere on the screen that can be saved. */
export type SavableFile = Readonly<{ isInSight: () => boolean; save: () => void }>

/** Who the host has signed in: it tells one from another, and undefined is nobody. */
export type SignedIn = Readonly<{
  get: () => string | undefined
  subscribe: (listener: () => void) => () => void
}>

export type FileDeskGiven = Readonly<{
  /** Of everyone who signs in here. Nothing is kept there while nobody is. */
  drafts?: DeviceDrafts | undefined
  person?: SignedIn | undefined
  mostWrites?: (() => number) | undefined
  picks?: DeviceText | undefined
  comparePicks?: DeviceText | undefined
}>

const NOBODY: SignedIn = { get: () => undefined, subscribe: () => () => undefined }

/** What the files shown in one window have in common. */
export class FileDesk {
  /** How often one press of save may write anew while others keep changing the file. */
  readonly mostWrites: () => number
  readonly picks: Picks
  readonly comparePicks: Picks
  readonly sights = new Sights()
  readonly #device: DeviceDrafts | undefined
  readonly #person: SignedIn
  readonly #shelves = new Map<string | undefined, DraftShelf>()
  readonly #savable = new Set<SavableFile>()

  constructor({
    drafts,
    person = NOBODY,
    mostWrites = () => mostWritesOf(undefined),
    picks,
    comparePicks,
  }: FileDeskGiven = {}) {
    this.#device = drafts
    this.#person = person
    this.mostWrites = mostWrites
    this.picks = new Picks(picks)
    this.comparePicks = new Picks(comparePicks)
  }

  readonly shelf = (): DraftShelf => {
    const person = this.#person.get()
    const known = this.#shelves.get(person)
    if (known !== undefined) return known
    const isKept = this.#device !== undefined && person !== undefined
    const shelf = new DraftShelf(isKept ? draftsOf(this.#device, person) : undefined)
    this.#shelves.set(person, shelf)
    return shelf
  }

  readonly watchShelf = (listener: () => void): (() => void) => this.#person.subscribe(listener)

  readonly marks: DraftMarks = {
    read: () => this.shelf().read(),
    kept: identity => this.shelf().kept(identity),
    relocate: (from, to) => this.shelf().relocate(from, to),
    watch: listener => {
      let stop = this.shelf().watch(listener)
      const leave = this.watchShelf(() => {
        stop()
        stop = this.shelf().watch(listener)
        listener()
      })
      return () => {
        leave()
        stop()
      }
    },
  }

  readonly isEveryonesKept = (): boolean =>
    [...this.#shelves.values()].every(each => each.isAllKept())
  readonly everyonesKept = async (): Promise<boolean> =>
    (await Promise.all([...this.#shelves.values()].map(each => each.allKept()))).every(Boolean)

  place(file: SavableFile): () => void {
    this.#savable.add(file)
    return () => this.#savable.delete(file)
  }

  /** The one put there last, of those in sight. */
  inSight(): SavableFile | undefined {
    return [...this.#savable].findLast(file => file.isInSight())
  }
}
