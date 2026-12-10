import type { Cancel, TimeSource, WaitOptions } from './source.ts'

/** What a round answers: rest till woken, come at an instant of the wall clock, or come again after a wait. */
export type Next = 'rest' | Readonly<{ at: number }> | Readonly<{ after: number }>

export type Rested<K> = Readonly<{ wake(key: K): void; stop(): void }>

export type RestedOptions = WaitOptions & Readonly<{ retryMs: number; retryCapMs: number }>

/** One loop per key that rests when its round found nothing to come back for. A wake starts a round; one that arrives while a round runs has the round done once more. A round that throws is tried again after a wait that doubles up to the cap. */
export function rested<K>(
  time: TimeSource,
  round: (key: K) => Promise<Next>,
  options: RestedOptions,
): Rested<K> {
  const { retryMs, retryCapMs, ...wait } = options
  const running = new Map<K, { again: boolean }>()
  const waiting = new Map<K, Cancel>()
  const failures = new Map<K, number>()
  let stopped = false

  const ended = (key: K, next: Next): void => {
    const turn = running.get(key)
    running.delete(key)
    if (stopped) return
    if (turn?.again === true) return start(key)
    if (next === 'rest') return
    const fire = (): void => {
      waiting.delete(key)
      start(key)
    }
    waiting.set(
      key,
      'at' in next ? time.at(next.at, fire, wait) : time.after(next.after, fire, wait),
    )
  }

  const start = (key: K): void => {
    running.set(key, { again: false })
    new Promise<Next>(resolve => resolve(round(key))).then(
      next => {
        failures.delete(key)
        ended(key, next)
      },
      () => {
        const failed = failures.get(key) ?? 0
        failures.set(key, failed + 1)
        ended(key, { after: Math.min(retryMs * 2 ** failed, retryCapMs) })
      },
    )
  }

  return {
    wake(key) {
      if (stopped) return
      const turn = running.get(key)
      if (turn !== undefined) {
        turn.again = true
        return
      }
      waiting.get(key)?.()
      waiting.delete(key)
      start(key)
    },
    stop() {
      stopped = true
      for (const cancel of waiting.values()) cancel()
      waiting.clear()
    },
  }
}
