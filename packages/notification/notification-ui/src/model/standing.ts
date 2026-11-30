import type { NotificationSummaryBody } from '@omne-harness/notification-protocol'

/** One thing a source says is open now and that is for the person, as the protocol lists it. */
export type StandingEntry = Readonly<{
  id: string
  source: string
  type: string
  subject: string | null
  title: string
  locator: Readonly<{ kind: string; ref: string }> | null
  since: NotificationSummaryBody['acceptedAt']
  level: 'weak' | 'strong'
}>

/** `absent`: the server has no such operation or the caller may not read, so the panel draws nothing of it. */
export type Standing =
  | Readonly<{ kind: 'idle' | 'absent' | 'unreadable' }>
  | Readonly<{ kind: 'read'; items: readonly StandingEntry[] }>

export type StandingAnswer =
  | Readonly<{ outcome: 'succeeded'; body: Readonly<{ items: readonly StandingEntry[] }> }>
  | Readonly<{ outcome: string }>

export type StandingReader = () => Promise<StandingAnswer>

/** The answer nobody can draw a list from never becomes an empty list. */
export function standingOf(answer: StandingAnswer): Standing {
  if (answer.outcome === 'succeeded' && 'body' in answer)
    return { kind: 'read', items: answer.body.items }
  return answer.outcome === 'denied' || answer.outcome === 'absent'
    ? { kind: 'absent' }
    : { kind: 'unreadable' }
}

const UNSENT: StandingAnswer = { outcome: 'unavailable' }

/** The open standing items of one tenant's person: read when asked, the last read on screen until the next answers. */
export class StandingDriver {
  #state: Standing = { kind: 'idle' }
  #reading = 0
  #disposed = false
  readonly #listeners = new Set<() => void>()
  readonly #reader: StandingReader

  constructor(reader: StandingReader) {
    this.#reader = reader
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  getState = (): Standing => this.#state

  read = (): void => {
    if (this.#disposed) return
    const token = (this.#reading += 1)
    void Promise.resolve()
      .then(this.#reader)
      .catch(() => UNSENT)
      .then(answer => {
        if (this.#disposed || token !== this.#reading) return
        this.#state = standingOf(answer)
        for (const listener of this.#listeners) listener()
      })
  }

  dispose(): void {
    this.#disposed = true
  }
}
