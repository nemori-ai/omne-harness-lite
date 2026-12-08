import type { ModelInvocationRef } from '@omne-harness/model-contract'
import type { SessionObservationPorts } from './ports.ts'

type Wait = SessionObservationPorts<unknown>['wait']

/** `ask` names the call to ask the Model for when the wait is over; null means the refresh is due. */
export type DuePlan = Readonly<{ delay: number; ask: ModelInvocationRef | null }>
export type Due = DuePlan & Readonly<{ elapsed: Promise<'elapsed'> }>

/** The waits of one observation: answers on a time limit, and the one wait for the next look when there is no target. */
export class Waits {
  readonly #wait: Wait
  readonly #timers = new Set<AbortController>()
  #due: (Due & Readonly<{ timer: AbortController }>) | undefined

  constructor(wait: Wait) {
    this.#wait = wait
  }

  #start(milliseconds: number): Readonly<{ timer: AbortController; elapsed: Promise<'elapsed'> }> {
    const timer = new AbortController()
    this.#timers.add(timer)
    const elapsed = this.#wait(milliseconds, timer.signal).then(answer =>
      answer === 'elapsed' ? ('elapsed' as const) : new Promise<never>(() => undefined),
    )
    return { timer, elapsed }
  }

  #end(timer: AbortController): void {
    timer.abort()
    this.#timers.delete(timer)
  }

  async timed<T>(milliseconds: number, other: Promise<T>): Promise<T | 'elapsed'> {
    const { timer, elapsed } = this.#start(milliseconds)
    const answer = await Promise.race([elapsed, other])
    this.#end(timer)
    return answer
  }

  /** The running wait for the next look; `plan` is asked only when none runs. */
  due(plan: () => DuePlan): Due {
    if (this.#due === undefined) {
      const planned = plan()
      this.#due = { ...this.#start(planned.delay), ...planned }
    }
    return this.#due
  }

  clearDue(): void {
    if (this.#due === undefined) return
    this.#end(this.#due.timer)
    this.#due = undefined
  }

  cancel(): void {
    for (const timer of this.#timers) timer.abort()
  }
}
