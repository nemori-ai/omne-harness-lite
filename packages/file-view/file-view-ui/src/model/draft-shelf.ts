import type { StoredDraft } from '@omne-harness/file-view-contract'
import type { DeviceDrafts } from './device-drafts.ts'

/** `only-here`: this device did not take it, and it goes with this window. */
export type DraftPlace = 'on-device' | 'only-here'

export type DraftMarks = Readonly<{
  /** The same map until something in it changes. */
  read: () => ReadonlyMap<string, DraftPlace>
  watch: (listener: () => void) => () => void
  /** Not while either file is open, which sees to it itself, nor to where another draft is. */
  relocate: (from: string, to: string) => Promise<void>
}>

/** The drafts of one person, on the device or only here. One write at a time for each file; one holder of each draft. */
export class DraftShelf implements DraftMarks {
  readonly #device: DeviceDrafts | undefined
  readonly #listeners = new Set<() => void>()
  /** Not on the device, or not yet; null is one to be taken away. */
  readonly #here = new Map<string, StoredDraft | null>()
  readonly #writing = new Set<string>()
  readonly #sealed = new Set<string>()
  readonly #leftBehind = new Map<string, Readonly<{ identity: string; where: string }>>()
  readonly #open = new Map<string, number>()
  readonly #holders = new Map<string, object>()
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

  take(identity: string, holder: object): boolean {
    if (this.#holders.has(identity)) return this.has(identity, holder)
    this.#holders.set(identity, holder)
    this.#tell()
    return true
  }

  leave(identity: string, holder: object): void {
    if (!this.has(identity, holder)) return
    this.#holders.delete(identity)
    this.#tell()
  }

  has(identity: string, holder: object): boolean {
    return this.#holders.get(identity) === holder
  }

  isElsewhere(identity: string, holder: object): boolean {
    return this.#holders.has(identity) && !this.has(identity, holder)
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

  hold(identity: string): () => void {
    this.#open.set(identity, (this.#open.get(identity) ?? 0) + 1)
    return () => {
      const left = (this.#open.get(identity) ?? 1) - 1
      if (left === 0) this.#open.delete(identity)
      else this.#open.set(identity, left)
    }
  }

  readonly relocate = async (from: string, to: string): Promise<void> => {
    const isOpen = (): boolean => this.#open.has(from) || this.#open.has(to)
    if (isOpen()) return
    const [draft, there] = [await this.find(from), await this.find(to)]
    if (draft === undefined || there !== undefined || isOpen()) return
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

  leaveBehind(identity: string, left: Readonly<{ identity: string; where: string }>): void {
    this.#leftBehind.set(identity, left)
    this.#tell()
  }

  leftBehind(identity: string): string | undefined {
    const left = this.#leftBehind.get(identity)
    return left !== undefined && this.#marks.has(left.identity) ? left.where : undefined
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
    this.#tell()
  }

  #tell(): void {
    for (const listener of this.#listeners) listener()
  }
}
