import {
  comes,
  leaves,
  NOBODY,
  takes,
  tells,
  type Audience,
  type Weight,
} from '@omne-harness/audience'
import type { TabHold } from '@omne-harness/browser-contract'
import type { PageNews, PageSize, PersonPage } from './live.ts'

export type TabSight = PageNews | Readonly<{ kind: 'held'; hold: TabHold }>

export type ViewRoom = Readonly<PageSize & { pixels: number }>

const LASTING: ReadonlySet<string> = new Set(['held', 'face', 'cursor', 'caret'])

function weigh(sight: TabSight): Weight {
  switch (sight.kind) {
    case 'picture':
      return { as: 'picture', number: sight.picture.number, alone: sight.picture.codec !== null }
    case 'asked':
      return { as: 'word', opens: `ask/${String(sight.ask)}` }
    case 'settled':
      return { as: 'word', settles: `ask/${String(sight.ask)}` }
    case 'held':
    case 'face':
    case 'cursor':
    case 'caret':
    case 'agent':
      return { as: 'now', name: sight.kind, lasts: LASTING.has(sight.kind) }
    default:
      return { as: 'word' }
  }
}

/** Those who watch one page. Pictures are taken only while there are any, and once for all of them. */
export class PageWatch {
  readonly #page: PersonPage
  readonly #left: () => void
  readonly #waiting = new Map<number, () => void>()
  #audience: Audience<TabSight> = NOBODY
  #came = 0
  #over = false

  /** `left`: the last one who watched is gone. */
  constructor(page: PersonPage, left: () => void) {
    this.#page = page
    this.#left = left
  }

  get watched(): boolean {
    return this.#audience.lines.size > 0
  }

  tell(sight: TabSight): void {
    const { audience, look } = tells(this.#audience, sight, weigh)
    this.#audience = audience
    this.#look(look)
    this.#wake()
  }

  watch(room: ViewRoom, signal: AbortSignal): AsyncGenerator<TabSight, 'closed'> {
    const who = (this.#came += 1)
    const leave = () => {
      signal.removeEventListener('abort', leave)
      const { audience, rest } = leaves(this.#audience, who)
      this.#audience = audience
      this.#waiting.get(who)?.()
      if (!rest || this.#over) return
      void this.#page.unwatch().catch(() => undefined)
      this.#left()
    }
    const { audience, look } = comes(this.#audience, who, room.pixels)
    this.#audience = audience
    if (this.#over || signal.aborted) leave()
    else {
      void this.#page.resize(room).catch(() => undefined)
      this.#look(look)
      signal.addEventListener('abort', leave, { once: true })
    }
    return this.#sights(who, leave)
  }

  async *#sights(who: number, leave: () => void): AsyncGenerator<TabSight, 'closed'> {
    try {
      while (!this.#over && this.#audience.lines.has(who)) {
        const { audience, sight, seen } = takes(this.#audience, who, weigh)
        this.#audience = audience
        if (seen !== null) this.#page.seen(seen)
        if (sight !== undefined) yield sight
        else await new Promise<void>(resolve => this.#waiting.set(who, resolve))
      }
      return 'closed'
    } finally {
      this.#waiting.delete(who)
      leave()
    }
  }

  end(): void {
    this.#over = true
    this.#wake()
  }

  #wake(): void {
    for (const wake of this.#waiting.values()) wake()
  }
  #look(pixels: number | null): void {
    if (pixels !== null) void this.#page.watch(pixels).catch(() => undefined)
  }
}
