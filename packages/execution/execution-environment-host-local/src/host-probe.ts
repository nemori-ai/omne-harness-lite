const monotonicMs = () =>
  /* wall-clock: operation-timing -- Age an unsatisfied probe answer for its retry. */ performance.now()

type ProbeAnswer = Readonly<{ kind: 'satisfied' | 'unsatisfied' | 'unknown' }>

export type PrerequisiteProbe<R extends ProbeAnswer> = Readonly<{
  facts(): 'satisfied' | 'unsatisfied' | 'unknown'
  ready(): Promise<R>
}>

export type OwnedPrerequisiteProbe<R extends ProbeAnswer> = PrerequisiteProbe<R> &
  Readonly<{ retire(): Promise<void> }>

export function createPrerequisiteProbe<R extends ProbeAnswer>(input: {
  retryMs: number
  boundMs: number
  probe: (boundMs: number, signal: AbortSignal) => Promise<R | Readonly<{ kind: 'unknown' }>>
}): OwnedPrerequisiteProbe<R | Readonly<{ kind: 'unknown' }>> {
  type Answer = R | Readonly<{ kind: 'unknown' }>
  const retirement = new AbortController()
  let reading: Answer | undefined
  let probedAt = 0
  let running: Promise<Answer> | undefined
  const probe = (): Promise<Answer> => {
    probedAt = monotonicMs()
    return input
      .probe(input.boundMs, retirement.signal)
      .catch((): Answer => ({ kind: 'unknown' }))
      .then(answer => {
        reading = answer
        return answer
      })
  }
  const stale = () =>
    reading !== undefined &&
    reading.kind !== 'satisfied' &&
    monotonicMs() - probedAt >= input.retryMs
  return Object.freeze({
    facts: () => (reading === undefined || reading.kind === 'unknown' ? 'unknown' : reading.kind),
    ready() {
      if (!retirement.signal.aborted && (running === undefined || stale())) {
        reading = undefined
        running = probe()
      }
      return running ?? Promise.resolve({ kind: 'unknown' })
    },
    async retire() {
      retirement.abort()
      await running
    },
  })
}
