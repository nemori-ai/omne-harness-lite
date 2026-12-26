import type { Chosen } from '../view-point.ts'

/** What the person chose in it, by the lines its source keeps. `isDrafted`: some of it is typed and not kept. */
export type SeenChosen = Chosen & Readonly<{ isDrafted: boolean }>

/** A file drawn somewhere, as whoever asks what is in front hears of it. */
export type SeenNow = Readonly<{
  identity: string
  name: string
  origin: string
  version: string
  isDrafted: boolean
  chosen: SeenChosen | null
}>

/** What the person has in front of them, at most one; null while no file is. */
export type FrontFile = Readonly<{
  read: () => SeenNow | null
  watch: (listener: () => void) => () => void
}>

type Shown = { isInSight: boolean; seen: SeenNow }

const same = (one: SeenNow | null, other: SeenNow | null): boolean =>
  JSON.stringify(one) === JSON.stringify(other)

/** Which of the files drawn are in sight, and which of the others are still held ready to come back at once. */
export class Sights {
  readonly #keptBehind: number
  readonly #listeners = new Set<() => void>()
  /** The one in sight last stands last. */
  readonly #shown = new Map<object, Shown>()
  #front: SeenNow | null = null
  #resting: ReadonlySet<object> = new Set()

  constructor(keptBehind = 4) {
    this.#keptBehind = keptBehind
  }

  readonly watch = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  readonly front: FrontFile = { read: () => this.#front, watch: this.watch }

  isResting(file: object): boolean {
    return this.#resting.has(file)
  }

  show(file: object, seen: SeenNow): void {
    const known = this.#shown.get(file)
    if (known !== undefined && same(known.seen, seen)) return
    this.#shown.set(file, { isInSight: known?.isInSight ?? false, seen })
    this.#tell()
  }

  sight(file: object, isInSight: boolean): void {
    const known = this.#shown.get(file)
    if (known === undefined || known.isInSight === isInSight) return
    this.#shown.delete(file)
    this.#shown.set(file, { ...known, isInSight })
    this.#tell()
  }

  leave(file: object): void {
    if (this.#shown.delete(file)) this.#tell()
  }

  /** One with something typed in it is never put to rest. */
  #tell(): void {
    const all = [...this.#shown]
    const front = all.findLast(([, { isInSight }]) => isInSight)?.[1].seen ?? null
    const behind = all.filter(([, { isInSight, seen }]) => !isInSight && !seen.isDrafted)
    const resting = new Set(
      behind.slice(0, Math.max(0, behind.length - this.#keptBehind)).map(([file]) => file),
    )
    const isSame =
      same(front, this.#front) &&
      resting.size === this.#resting.size &&
      [...resting].every(file => this.#resting.has(file))
    if (isSame) return
    if (!same(front, this.#front)) this.#front = front
    this.#resting = resting
    for (const listener of this.#listeners) listener()
  }
}
