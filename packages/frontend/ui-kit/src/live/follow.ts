import { Again, timeout, type Schedule } from './again.ts'

export type Link = 'reading' | 'live' | 'away' | 'closed' | 'refused'
type End = Readonly<{ kind: string; outcome?: string }>

const AGAIN_MS = 1_000
const linkAfter = (end: End): Link => {
  if (end.kind === 'ended') return 'closed'
  if (end.kind !== 'refused') return 'away'
  return end.outcome === 'basis-unavailable' ? 'away' : 'refused'
}

export type FollowParts<R, F> = Readonly<{
  open: (room: R, signal: AbortSignal) => AsyncIterator<F, End>
  hear: (frame: F) => void
  link: (link: Link) => void
  fresh?: () => void
}>

export class Follow<R, F> {
  #room: R | undefined
  #following: AbortController | undefined
  readonly #parts: FollowParts<R, F>
  readonly #again: Again

  constructor(parts: FollowParts<R, F>, schedule: Schedule = timeout) {
    this.#parts = parts
    this.#again = new Again(AGAIN_MS, schedule)
  }

  look(room: R): void {
    this.#room = room
    this.again()
  }
  leave(): void {
    this.#room = undefined
    this.again()
  }
  again(): void {
    this.#again.stop()
    this.#open()
  }

  #open(): void {
    this.#following?.abort()
    this.#following = undefined
    this.#parts.fresh?.()
    const room = this.#room
    if (room === undefined) return
    const following = new AbortController()
    this.#following = following
    void this.#follow(room, following.signal).then(link => {
      if (following !== this.#following) return
      this.#parts.link(link)
      if (link === 'away') this.#again.later(() => this.#open())
    })
  }

  async #follow(room: R, signal: AbortSignal): Promise<Link> {
    try {
      const frames = this.#parts.open(room, signal)
      for (;;) {
        const next = await frames.next()
        if (signal.aborted) return 'away'
        if (next.done === true) return linkAfter(next.value)
        this.#again.came()
        this.#parts.hear(next.value)
      }
    } catch {
      return 'away'
    }
  }
}
