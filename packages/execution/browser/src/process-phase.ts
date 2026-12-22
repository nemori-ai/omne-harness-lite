export type Phase = 'none' | 'leasing' | 'starting' | 'up' | 'ending'

export type ProcessState = Readonly<{
  phase: Phase
  generation: number
  /** How many processes came up so far. */
  issued: number
  tripped: boolean
  stopped: boolean
  /** The start under way was given up. */
  aborted: boolean
}>

export const PROCESS_START: ProcessState = {
  phase: 'none',
  generation: 0,
  issued: 0,
  tripped: false,
  stopped: false,
  aborted: false,
}

export type ProcessEvent =
  | { readonly kind: 'ensure' }
  | { readonly kind: 'leased'; readonly answer: 'held' | 'full' | 'unreachable' }
  | { readonly kind: 'started'; readonly ok: boolean }
  | { readonly kind: 'start-stopped' }
  | { readonly kind: 'released' }
  | { readonly kind: 'gone' }
  | { readonly kind: 'trip' }
  | { readonly kind: 'stop' }
  | { readonly kind: 'idle'; readonly generation: number; readonly quiet: boolean }

/** What the shell does next; `answer` settles every caller waiting on the start under way. */
export type ProcessEffect =
  | { readonly do: 'none' }
  | { readonly do: 'refuse' }
  | { readonly do: 'lease' }
  | { readonly do: 'join' }
  | { readonly do: 'current' }
  | { readonly do: 'after-ending' }
  | { readonly do: 'start' }
  | { readonly do: 'abort' }
  | { readonly do: 'stop-started' }
  | { readonly do: 'release' }
  | { readonly do: 'answer'; readonly answer: 'up' | 'capacity' | 'unavailable' }
  | { readonly do: 'end' }
  | { readonly do: 'stop-up' }
  | { readonly do: 'settle-stop' }

export type ProcessStep = Readonly<{ state: ProcessState; effect: ProcessEffect }>

const NONE: ProcessEffect = { do: 'none' }
const same = (state: ProcessState, effect: ProcessEffect = NONE): ProcessStep => ({ state, effect })
const starting = (phase: Phase) => phase === 'leasing' || phase === 'starting'

/** One event on the process; every phase answers every event, the ones that cannot happen leave it as it was. */
export function stepPhase(state: ProcessState, event: ProcessEvent): ProcessStep {
  switch (event.kind) {
    case 'ensure':
      if (state.stopped || state.tripped) return same(state, { do: 'refuse' })
      if (state.phase === 'none')
        return same({ ...state, phase: 'leasing', aborted: false }, { do: 'lease' })
      if (starting(state.phase)) return same(state, { do: 'join' })
      return same(state, { do: state.phase === 'up' ? 'current' : 'after-ending' })
    case 'leased':
      if (state.phase !== 'leasing') return same(state)
      if (event.answer !== 'held')
        return same(
          { ...state, phase: 'none' },
          { do: 'answer', answer: event.answer === 'full' ? 'capacity' : 'unavailable' },
        )
      if (state.aborted) return same(state, { do: 'release' })
      return same({ ...state, phase: 'starting' }, { do: 'start' })
    case 'started':
      if (state.phase !== 'starting') return same(state)
      if (!event.ok) return same(state, { do: 'release' })
      if (state.aborted) return same(state, { do: 'stop-started' })
      return same(
        { ...state, phase: 'up', issued: state.issued + 1, generation: state.issued + 1 },
        { do: 'answer', answer: 'up' },
      )
    case 'start-stopped':
      return starting(state.phase) ? same(state, { do: 'release' }) : same(state)
    case 'released':
      if (starting(state.phase))
        return same(
          { ...state, phase: 'none', aborted: false },
          { do: 'answer', answer: 'unavailable' },
        )
      return state.phase === 'ending' ? same({ ...state, phase: 'none' }) : same(state)
    case 'gone':
      return state.phase === 'up'
        ? same({ ...state, phase: 'ending', generation: 0 }, { do: 'end' })
        : same(state)
    case 'trip':
      if (state.tripped) return same(state)
      return halted({ ...state, tripped: true }, 'stop-up')
    case 'stop':
      return halted({ ...state, stopped: true }, 'settle-stop')
    case 'idle':
      return state.phase === 'up' && state.generation === event.generation && event.quiet
        ? same(state, { do: 'stop-up' })
        : same(state)
  }
}

function halted(state: ProcessState, up: 'stop-up' | 'settle-stop'): ProcessStep {
  if (starting(state.phase)) return same({ ...state, aborted: true }, { do: 'abort' })
  if (state.phase === 'up') return same(state, { do: up })
  return same(state)
}
