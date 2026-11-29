/** How the calls of one version of one plugin of one tenant stand: failures in a row, or stopped by the floor. */
export type Strikes = Readonly<{ kind: 'counting'; n: number }> | Readonly<{ kind: 'stopped' }>

/** How one call settled, for this count: answered, failed by the plugin (threw, ran past its time limit), or terminated by another call. */
export type StrikeEvent = 'answered' | 'failed' | 'terminated'

export type StrikeStep = Readonly<{ state: Strikes; stop: boolean }> | 'unreachable'

export const STRIKES_START: Strikes = Object.freeze({ kind: 'counting', n: 0 })

type Row = 'below' | 'last' | 'stopped'

const count = (n: number): StrikeStep => ({ state: { kind: 'counting', n }, stop: false })

const T2: Readonly<Record<Row, Readonly<Record<StrikeEvent, (n: number) => StrikeStep>>>> = {
  below: { answered: () => count(0), failed: n => count(n + 1), terminated: count },
  last: {
    answered: () => count(0),
    failed: () => ({ state: { kind: 'stopped' }, stop: true }),
    terminated: count,
  },
  stopped: {
    answered: () => 'unreachable',
    failed: () => 'unreachable',
    terminated: () => 'unreachable',
  },
}

/** One call settled: the next standing of the count, and whether the floor is to stop this version now. */
export function stepStrikes(state: Strikes, event: StrikeEvent, limit: number): StrikeStep {
  if (state.kind === 'stopped') return T2.stopped[event](0)
  return T2[state.n >= limit - 1 ? 'last' : 'below'][event](state.n)
}
