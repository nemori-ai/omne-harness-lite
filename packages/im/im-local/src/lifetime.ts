/** Counts what is in flight, and once the stop began lets nothing more in. */
export function createLifetime() {
  const pending = new Set<Promise<unknown>>()
  let isStopping = false
  return {
    /** Wraps every operation of a face: once the stop began it answers `stopped`, and it is counted while it runs. */
    guarded<F extends object>(face: F, stopped: unknown): F {
      const wrapped = Object.entries(face).map(([name, operation]) => {
        const run = operation as (...args: unknown[]) => Promise<unknown>
        const guard = (...args: unknown[]): Promise<unknown> => {
          if (isStopping) return Promise.resolve(stopped)
          const work = run(...args)
          const done = (): void => void pending.delete(work)
          pending.add(work)
          work.then(done, done)
          return work
        }
        return [name, guard]
      })
      return Object.fromEntries(wrapped) as F
    },
    async drain(): Promise<void> {
      isStopping = true
      await Promise.allSettled(pending)
    },
  }
}
