import type { LegRef, LegView } from '@omne-harness/live-contract'
import type { LiveFaces } from './ports.ts'

/** How long the device that gave an offer may go without watching its leg before the server ends it as left; the
 * same as the device's own grace. The application may give another. */
export const DEVICE_ABSENCE_MS = 10_000

export type AbsenceTimers = Readonly<{ after(ms: number, run: () => void): () => void }>

export const SYSTEM_ABSENCE_TIMERS: AbsenceTimers = {
  after(ms, run) {
    const handle = setTimeout(run, ms)
    handle.unref?.()
    return () => clearTimeout(handle)
  },
}

type Held = {
  readonly ref: LegRef
  readonly login: string
  watching: number
  away: (() => void) | null
}

/** The legs this plugin opened that have not been seen to end. A leg the offering login does not watch for the
 * absence ends as left, so a crashed device leaves no leg waiting; the protocol going away ends them as lost. */
export class HeldLegs {
  readonly #held = new Map<string, Held>()
  readonly #legs: () => LiveFaces | undefined
  readonly #absenceMs: number
  readonly #timers: AbsenceTimers

  constructor(legs: () => LiveFaces | undefined, absenceMs: number, timers: AbsenceTimers) {
    this.#legs = legs
    this.#absenceMs = absenceMs
    this.#timers = timers
  }

  hold(view: LegView, login: string): void {
    if (view.state === 'ended') return this.ended(view.leg)
    if (this.#held.has(view.leg.leg)) return
    const held: Held = { ref: view.leg, login, watching: 0, away: null }
    this.#held.set(view.leg.leg, held)
    this.#awayFrom(held)
  }

  ended(ref: LegRef): void {
    this.#held.get(ref.leg)?.away?.()
    this.#held.delete(ref.leg)
  }

  /** A watch of the leg opened; the release closes it. Only the login that gave the offer counts. */
  watch(ref: LegRef, login: string): () => void {
    const held = this.#held.get(ref.leg)
    if (held === undefined || held.login !== login) return () => undefined
    held.watching += 1
    held.away?.()
    held.away = null
    let released = false
    return () => {
      if (released) return
      released = true
      held.watching -= 1
      if (this.#held.get(ref.leg) === held) this.#awayFrom(held)
    }
  }

  #awayFrom(held: Held): void {
    if (held.watching > 0 || held.away !== null) return
    held.away = this.#timers.after(this.#absenceMs, () => {
      held.away = null
      if (this.#held.get(held.ref.leg) !== held || held.watching > 0) return
      this.#held.delete(held.ref.leg)
      void this.#legs()
        ?.leave({ tenant: held.ref.tenant, leg: held.ref })
        .catch(() => null)
    })
  }

  /** Ends every leg held as lost, on the legs there now; with no legs there they are already gone. */
  async loseAll(): Promise<void> {
    const held = [...this.#held.values()]
    for (const each of held) each.away?.()
    this.#held.clear()
    const legs = this.#legs()
    if (legs === undefined) return
    await Promise.all(
      held.map(({ ref }) => legs.lose({ tenant: ref.tenant, leg: ref }).catch(() => null)),
    )
  }
}
