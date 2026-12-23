import type { TabHold } from '@omne-harness/browser-contract'
import type { AskedQuestion, PageNews, PageSize, PersonPage } from './live.ts'

/** What one who watches a tab is told: its page, and in whose hands it is, in the order it happened. */
export type TabSight = PageNews | Readonly<{ kind: 'held'; hold: TabHold }>

/** The room somebody watches in: the size the page takes, and how many pixels wide its pictures are at most. */
export type ViewRoom = Readonly<PageSize & { pixels: number }>

type Lasting = 'held' | 'face' | 'cursor' | 'caret'
const LASTING: ReadonlySet<string> = new Set<Lasting>(['held', 'face', 'cursor', 'caret'])
/** Only the latest of these says anything, so one who is behind is told that one alone. */
const LATEST: ReadonlySet<string> = new Set([...LASTING, 'agent'])

const PICTURES_AHEAD = 3

/** One who watches. Whoever takes too long loses the pictures in between and goes on from one that stands on its own. */
class Viewer {
  #told: TabSight[] = []
  #lost = true
  #over = false
  #wake: (() => void) | undefined
  readonly pixels: number

  constructor(pixels: number) {
    this.pixels = pixels
  }

  /** True when the next picture has to stand on its own. */
  tell(sight: TabSight): boolean {
    if (sight.kind === 'picture') {
      if (this.#lost && sight.picture.codec === null) return false
      if (this.#told.filter(({ kind }) => kind === 'picture').length >= PICTURES_AHEAD) {
        this.#told = this.#told.filter(({ kind }) => kind !== 'picture')
        this.#lost = true
        return true
      }
      this.#lost = false
    } else if (LATEST.has(sight.kind))
      this.#told = this.#told.filter(({ kind }) => kind !== sight.kind)
    this.#told.push(sight)
    this.#wake?.()
    return false
  }

  end(): void {
    this.#over = true
    this.#wake?.()
  }

  async next(): Promise<TabSight | undefined> {
    while (this.#told.length === 0 && !this.#over)
      await new Promise<void>(resolve => {
        this.#wake = resolve
      })
    return this.#over ? undefined : this.#told.shift()
  }
}

/** Those who watch one page. Pictures are taken only while there are any, and once for all of them. */
export class PageWatch {
  readonly #page: PersonPage
  readonly #left: () => void
  readonly #viewers = new Set<Viewer>()
  readonly #last = new Map<string, TabSight>()
  readonly #asks = new Map<number, AskedQuestion>()
  #taken = 0
  #over = false

  /** `left`: the last one who watched is gone. */
  constructor(page: PersonPage, left: () => void) {
    this.#page = page
    this.#left = left
  }

  get watched(): boolean {
    return this.#viewers.size > 0
  }

  tell(sight: TabSight): void {
    if (LASTING.has(sight.kind)) this.#last.set(sight.kind, sight)
    if (sight.kind === 'asked') this.#asks.set(sight.ask, sight)
    if (sight.kind === 'settled') this.#asks.delete(sight.ask)
    const lost = [...this.#viewers].filter(viewer => viewer.tell(sight))
    if (lost.length > 0) this.#look()
  }

  /** What there is to see from now on; it ends with the tab, or when `signal` says so. */
  watch(room: ViewRoom, signal: AbortSignal): AsyncGenerator<TabSight, 'closed'> {
    const viewer = new Viewer(room.pixels)
    for (const sight of this.#last.values()) viewer.tell(sight)
    for (const asked of this.#asks.values()) viewer.tell({ kind: 'asked', ...asked })
    this.#viewers.add(viewer)
    if (this.#over || signal.aborted) viewer.end()
    else {
      void this.#page.resize(room).catch(() => undefined)
      this.#look()
    }
    const stop = () => viewer.end()
    signal.addEventListener('abort', stop, { once: true })
    const leave = () => {
      signal.removeEventListener('abort', stop)
      if (!this.#viewers.delete(viewer) || this.#over || this.watched) return
      void this.#page.unwatch().catch(() => undefined)
      this.#left()
    }
    return this.#sights(viewer, leave)
  }

  async *#sights(viewer: Viewer, leave: () => void): AsyncGenerator<TabSight, 'closed'> {
    try {
      for (;;) {
        const sight = await viewer.next()
        if (sight === undefined) return 'closed'
        if (sight.kind === 'picture') this.#took(sight.picture.number)
        yield sight
      }
    } finally {
      leave()
    }
  }

  end(): void {
    this.#over = true
    for (const viewer of this.#viewers) viewer.end()
  }

  /** The one furthest ahead sets the pace; those behind it skip. */
  #took(picture: number): void {
    if (picture <= this.#taken) return
    this.#taken = picture
    this.#page.seen(picture)
  }

  #look(): void {
    const pixels = Math.max(...[...this.#viewers].map(viewer => viewer.pixels))
    void this.#page.watch(pixels).catch(() => undefined)
  }
}
