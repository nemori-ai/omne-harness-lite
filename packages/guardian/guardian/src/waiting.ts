import type { GuardianPorts } from './ports.ts'

type Running = { readonly settled: Promise<void>; wake(): void; stop(): void }

/** The reviews somebody here waits for, each until it is told or late. */
export function createWaiting(clock: GuardianPorts['clock']) {
  const running = new Map<string, Running>()
  return {
    running: running as ReadonlyMap<string, Running>,
    wake(id: string): void {
      const one = running.get(id)
      running.delete(id)
      one?.stop()
      one?.wake()
    },
    runs(id: string, forMs: number, late: () => void): Running {
      const known = running.get(id)
      if (known !== undefined) return known
      const { promise, resolve } = Promise.withResolvers<void>()
      const made = { settled: promise, wake: resolve, stop: clock.after(Math.max(forMs, 0), late) }
      running.set(id, made)
      return made
    },
  }
}
