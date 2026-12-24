import type { StoredDraft } from '@omne-harness/file-view-contract'
import type { DeviceDrafts } from './device-drafts.ts'

/** `only-here`: this device did not take it, and it goes with this window. */
export type DraftPlace = 'on-device' | 'only-here'

export type DraftMarks = Readonly<{
  /** The same map until something in it changes. */
  read: () => ReadonlyMap<string, DraftPlace>
  watch: (listener: () => void) => () => void
  /** The file is at another source now. The draft stays where it is while the file is open, which sees to it itself, or
   * while there is another one there. */
  relocate: (from: string, to: string) => Promise<void>
}>

/** The drafts of this device, and those it does not take. One write at a time for each file, always of the latest. */
export class DraftShelf implements DraftMarks {
  readonly #device: DeviceDrafts | undefined
  readonly #listeners = new Set<() => void>()
  /** Not on the device, or not yet; null is one to be taken away. */
  readonly #here = new Map<string, StoredDraft | null>()
  readonly #writing = new Set<string>()
  /** What the device has for these is not to be written over. */
  readonly #sealed = new Set<string>()
  /** Another draft of the same file, left where the file was before: said in words. */
  readonly #left = new Map<string, string>()
  readonly #held = new Map<string, number>()
  #marks: ReadonlyMap<string, DraftPlace> = new Map()

  constructor(device?: DeviceDrafts) {
    this.#device = device
    void device?.identities().then(
      identities => {
        for (const identity of identities)
          if (!this.#marks.has(identity)) this.#mark(identity, 'on-device')
      },
      () => undefined,
    )
  }

  readonly read = (): ReadonlyMap<string, DraftPlace> => this.#marks

  readonly watch = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  async find(identity: string): Promise<unknown> {
    const here = this.#here.get(identity)
    if (here !== undefined) return here ?? undefined
    try {
      return await this.#device?.read(identity)
    } catch {
      this.#sealed.add(identity)
      return undefined
    }
  }

  keep(identity: string, draft: StoredDraft | null): void {
    if (draft === null && !this.#marks.has(identity)) return
    const isSealed = this.#sealed.has(identity)
    if (this.#device === undefined || isSealed) {
      if (draft === null) this.#here.delete(identity)
      else this.#here.set(identity, draft)
      this.#mark(identity, draft !== null ? 'only-here' : isSealed ? 'on-device' : null)
      return
    }
    this.#here.set(identity, draft)
    if (draft === null) this.#mark(identity, null)
    else if (!this.#marks.has(identity)) this.#mark(identity, 'on-device')
    void this.#write(identity, this.#device)
  }

  /** A file is open: its draft is not taken elsewhere behind its back. */
  hold(identity: string): () => void {
    this.#held.set(identity, (this.#held.get(identity) ?? 0) + 1)
    return () => {
      const left = (this.#held.get(identity) ?? 1) - 1
      if (left === 0) this.#held.delete(identity)
      else this.#held.set(identity, left)
    }
  }

  readonly relocate = async (from: string, to: string): Promise<void> => {
    if (this.#held.has(from)) return
    const [draft, there] = [await this.find(from), await this.find(to)]
    if (draft === undefined || there !== undefined || this.#held.has(from)) return
    this.keep(to, draft as StoredDraft)
    this.keep(from, null)
  }

  seal(identity: string): void {
    this.#sealed.add(identity)
  }

  async giveUp(identity: string): Promise<void> {
    await this.#device?.remove(identity)
    this.#sealed.delete(identity)
    const here = this.#here.get(identity)
    if (here === undefined) this.#mark(identity, null)
    else this.keep(identity, here)
  }

  leaveBehind(identity: string, words: string): void {
    this.#left.set(identity, words)
  }

  leftBehind(identity: string): string | undefined {
    return this.#left.get(identity)
  }

  async #write(identity: string, device: DeviceDrafts): Promise<void> {
    if (this.#writing.has(identity)) return
    this.#writing.add(identity)
    for (let draft = this.#here.get(identity); draft !== undefined;) {
      const isTaken = await (
        draft === null ? device.remove(identity) : device.write(identity, draft)
      ).then(
        () => true,
        () => false,
      )
      const latest = this.#here.get(identity)
      if (latest === draft) {
        if (isTaken) this.#here.delete(identity)
        if (draft !== null) this.#mark(identity, isTaken ? 'on-device' : 'only-here')
        break
      }
      draft = latest
    }
    this.#writing.delete(identity)
  }

  #mark(identity: string, place: DraftPlace | null): void {
    if ((this.#marks.get(identity) ?? null) === place) return
    const marks = new Map(this.#marks)
    if (place === null) marks.delete(identity)
    else marks.set(identity, place)
    this.#marks = marks
    for (const listener of this.#listeners) listener()
  }
}
