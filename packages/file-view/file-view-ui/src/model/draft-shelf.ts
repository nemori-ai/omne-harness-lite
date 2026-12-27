import type { StoredDraft } from '@omne-harness/file-view-contract'
import type { DeviceDrafts } from './device-drafts.ts'

/** `only-here`: this device did not take it, and it goes with this window. Whether it has all of another, `kept` tells. */
export type DraftPlace = 'drafted' | 'only-here'

const LONGEST_WAIT_MS = 3_000

const within = (ms: number, done: Promise<unknown>): Promise<void> =>
  new Promise(resolve => {
    const waiting = setTimeout(resolve, ms)
    void done.then(() => {
      clearTimeout(waiting)
      resolve()
    })
  })

export type DraftMarks = Readonly<{
  /** The same map until something in it changes. */
  read: () => ReadonlyMap<string, DraftPlace>
  watch: (listener: () => void) => () => void
  /** Whether this device has all of it, once it has said so or takes too long: what it has not is `only-here` then. */
  kept: (identity: string) => Promise<boolean>
  /** Not while either file is open, which sees to it itself, nor to where another draft is. */
  relocate: (from: string, to: string) => Promise<void>
}>

/** One draft from when it is made, whatever its file is called meanwhile. `unkept`: what the device has not taken. */
type Draft = { at: string | null; unkept: StoredDraft | null }

/** The drafts of one person, on the device or only here. One write at a time; one holder of each draft. */
export class DraftShelf implements DraftMarks {
  readonly #device: DeviceDrafts | undefined
  readonly #listeners = new Set<() => void>()
  readonly #drafts = new Map<string, Draft>()
  /** Whose draft the device has, or may have, under each name. */
  readonly #onDevice = new Map<string, Draft>()
  readonly #due = new Set<Draft>()
  readonly #waiting = new Set<() => void>()
  #writing: ReadonlySet<Draft> | null = null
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
          if (!this.#marks.has(identity) && !this.#onDevice.has(identity)) {
            this.#draftAt(identity)
            this.#mark(identity, 'drafted')
          }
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
    const draft = this.#drafts.get(identity)
    if (draft !== undefined && draft.unkept !== null) return draft.unkept
    if (draft === undefined && this.#onDevice.has(identity)) return undefined
    try {
      return await this.#device?.read(identity)
    } catch {
      this.#sealed.add(identity)
      return undefined
    }
  }

  keep(identity: string, stored: StoredDraft | null): void {
    if (stored === null) return this.#letGo(identity)
    const draft = this.#draftAt(identity)
    draft.unkept = stored
    if (this.#device === undefined || this.#sealed.has(identity))
      return this.#mark(identity, 'only-here')
    if (!this.#marks.has(identity)) this.#mark(identity, 'drafted')
    this.#write(draft, this.#device)
  }

  move(from: string, to: string, stored: StoredDraft): void {
    if (this.#device === undefined || this.#sealed.has(from)) this.#letGo(from)
    else {
      const draft = this.#draftAt(from)
      const writtenOver = this.#drafts.get(to)
      if (writtenOver !== undefined) writtenOver.at = null
      this.#drafts.delete(from)
      this.#drafts.set(to, draft)
      draft.at = to
      this.#mark(from, null)
    }
    this.keep(to, stored)
  }

  isAllKept(): boolean {
    return [...this.#drafts.values()].every(({ unkept }) => unkept === null)
  }

  readonly kept = (identity: string): Promise<boolean> => {
    const draft = this.#drafts.get(identity)
    return this.#keptOf(draft === undefined ? [] : [draft])
  }
  readonly allKept = (): Promise<boolean> => this.#keptOf([...this.#drafts.values()])

  async #keptOf(drafts: readonly Draft[]): Promise<boolean> {
    await within(LONGEST_WAIT_MS, Promise.all(drafts.map(each => this.#answered(each))))
    const left = drafts.filter(({ unkept }) => unkept !== null)
    for (const { at } of left) if (at !== null) this.#mark(at, 'only-here')
    return left.length === 0
  }

  /** Once the device took what is typed by then, or did not. */
  async #answered(draft: Draft): Promise<void> {
    while (this.#due.has(draft) || this.#writing?.has(draft) === true)
      await new Promise<void>(resolve => void this.#waiting.add(resolve))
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
    this.move(from, to, draft as StoredDraft)
  }

  seal(identity: string): void {
    this.#sealed.add(identity)
  }

  async giveUp(identity: string): Promise<void> {
    await this.#device?.writeAll([], [identity])
    this.#sealed.delete(identity)
    const unkept = this.#drafts.get(identity)?.unkept ?? null
    if (unkept !== null) return this.keep(identity, unkept)
    this.#drafts.delete(identity)
    this.#onDevice.delete(identity)
    this.#mark(identity, null)
  }

  leaveBehind(identity: string, left: Readonly<{ identity: string; where: string }>): void {
    this.#leftBehind.set(identity, left)
    this.#tell()
  }

  leftBehind(identity: string): string | undefined {
    const left = this.#leftBehind.get(identity)
    return left !== undefined && this.#marks.has(left.identity) ? left.where : undefined
  }

  /** What the device has under a name nobody has asked for yet is taken for an earlier text of the same draft. */
  #draftAt(identity: string): Draft {
    const known = this.#drafts.get(identity)
    if (known !== undefined) return known
    const draft: Draft = { at: identity, unkept: null }
    this.#drafts.set(identity, draft)
    if (!this.#onDevice.has(identity)) this.#onDevice.set(identity, draft)
    return draft
  }

  #letGo(identity: string): void {
    const draft = this.#drafts.get(identity)
    if (draft === undefined) return
    const isSealed = this.#sealed.has(identity)
    draft.unkept = null
    if (isSealed) return this.#mark(identity, 'drafted')
    draft.at = null
    this.#drafts.delete(identity)
    this.#mark(identity, null)
    if (this.#device !== undefined) this.#write(draft, this.#device)
  }

  #write(draft: Draft, device: DeviceDrafts): void {
    this.#due.add(draft)
    if (this.#writing === null) void this.#writeAll(device)
  }

  /** With one draft go those of which the device has the last text under a name that is written over. */
  #together(draft: Draft): ReadonlyMap<string, readonly [Draft, StoredDraft]> {
    const all = new Map<string, readonly [Draft, StoredDraft]>()
    for (let each: Draft | undefined = draft; each !== undefined;) {
      const { at, unkept }: Draft = each
      if (at === null || unkept === null || all.has(at)) break
      all.set(at, [each, unkept])
      each = this.#onDevice.get(at)
    }
    return all
  }

  async #writeAll(device: DeviceDrafts): Promise<void> {
    for (const draft of this.#due) {
      const entries = this.#together(draft)
      const written = new Set([draft, ...[...entries.values()].map(([each]) => each)])
      const gone = [...this.#onDevice].flatMap(([name, { at }]) =>
        !entries.has(name) && (at === null || entries.has(at)) ? [name] : [],
      )
      for (const each of written) this.#due.delete(each)
      if (entries.size + gone.length === 0) continue
      this.#writing = written
      const isTaken = await device
        .writeAll(
          [...entries].map(([name, [, stored]]) => [name, stored]),
          gone,
        )
        .then(
          () => true,
          () => false,
        )
      for (const name of isTaken ? gone : []) this.#onDevice.delete(name)
      for (const [name, [each, stored]] of entries) {
        if (isTaken) this.#onDevice.set(name, each)
        if (each.at !== name || each.unkept !== stored) continue
        if (isTaken) each.unkept = null
        this.#mark(name, isTaken ? 'drafted' : 'only-here')
      }
      this.#writing = null
      for (const look of this.#waiting) look()
      this.#waiting.clear()
    }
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
