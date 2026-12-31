/** Counts what is in flight, and once the stop began lets nothing more in. */
export function createLifetime() {
  const pending = new Set<Promise<unknown>>()
  let isStopping = false
  return {
    stopping: () => isStopping,
    keep<T>(work: Promise<T>): Promise<T> {
      pending.add(work)
      const done = () => void pending.delete(work)
      work.then(done, done)
      return work
    },
    async drain(): Promise<void> {
      isStopping = true
      await Promise.allSettled(pending)
    },
  }
}
export type Lifetime = ReturnType<typeof createLifetime>

/** Wraps every operation of a face: once the stop began it answers `stopped`, and it is counted while it runs. */
export function guarded<F extends object>(face: F, lifetime: Lifetime, stopped: unknown): F {
  const wrapped = Object.entries(face).map(([name, operation]) => {
    const run = operation as (...args: unknown[]) => Promise<unknown>
    const guard = (...args: unknown[]) =>
      lifetime.stopping() ? Promise.resolve(stopped) : lifetime.keep(run(...args))
    return [name, guard]
  })
  return Object.fromEntries(wrapped) as F
}
