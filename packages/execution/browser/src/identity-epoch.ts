/** The tenant identity of one browser process, by generation: a result of an older generation changes nothing. */
export type IdentityState<D> = Readonly<{
  epoch: number
  driver: D | null
  loaded: 'none' | 'pending' | 'ready'
  /** The browser has the identity: a load brings nothing into it again. */
  inPlace: boolean
  dirty: boolean
}>

export const identityStart = <D>(): IdentityState<D> => ({
  epoch: 0,
  driver: null,
  loaded: 'none',
  inPlace: false,
  dirty: false,
})

export type IdentityEvent<D> =
  | { readonly kind: 'ready'; readonly driver: D }
  | { readonly kind: 'loaded'; readonly epoch: number; readonly driver: D; readonly ok: boolean }
  | { readonly kind: 'changed'; readonly driver: D }
  | { readonly kind: 'keep' }
  | { readonly kind: 'not-kept'; readonly driver: D }
  | { readonly kind: 'ended' }
  | { readonly kind: 'clear' }
  | { readonly kind: 'cleared' }

export type IdentityEffect<D> =
  | { readonly do: 'none' }
  | { readonly do: 'join' }
  | { readonly do: 'load'; readonly epoch: number; readonly driver: D; readonly watch: boolean }
  | { readonly do: 'settle'; readonly answer: 'ready' | 'unavailable' }
  | { readonly do: 'quiet' }
  | { readonly do: 'export'; readonly epoch: number; readonly driver: D }
  | { readonly do: 'clear'; readonly epoch: number }

export type IdentityStep<D> = Readonly<{ state: IdentityState<D>; effect: IdentityEffect<D> }>

/** Whether a result begun at `epoch` on `driver` may still change the state or the keep. */
export const isCurrent = <D>(state: IdentityState<D>, epoch: number, driver: D | null): boolean =>
  state.epoch === epoch && state.driver === driver

const NONE = { do: 'none' } as const

/** One event on the identity; every state answers every event (T1 of the run's formal guard). */
export function stepIdentity<D>(state: IdentityState<D>, event: IdentityEvent<D>): IdentityStep<D> {
  switch (event.kind) {
    case 'ready': {
      if (state.driver !== event.driver) {
        const epoch = state.epoch + 1
        return {
          state: { epoch, driver: event.driver, loaded: 'pending', inPlace: false, dirty: false },
          effect: { do: 'load', epoch, driver: event.driver, watch: true },
        }
      }
      if (state.loaded !== 'none') return { state, effect: { do: 'join' } }
      return {
        state: { ...state, loaded: 'pending' },
        effect: { do: 'load', epoch: state.epoch, driver: event.driver, watch: false },
      }
    }
    case 'loaded':
      if (!isCurrent(state, event.epoch, event.driver) || state.loaded !== 'pending')
        return { state, effect: { do: 'settle', answer: 'unavailable' } }
      return {
        state: { ...state, loaded: event.ok ? 'ready' : 'none', inPlace: event.ok },
        effect: { do: 'settle', answer: event.ok ? 'ready' : 'unavailable' },
      }
    case 'changed':
      return state.driver === event.driver
        ? { state: { ...state, dirty: true }, effect: { do: 'quiet' } }
        : { state, effect: NONE }
    case 'keep':
      if (state.driver === null || !state.dirty) return { state, effect: NONE }
      return {
        state: { ...state, dirty: false },
        effect: { do: 'export', epoch: state.epoch, driver: state.driver },
      }
    case 'not-kept':
      return state.driver === event.driver
        ? { state: { ...state, dirty: true }, effect: NONE }
        : { state, effect: NONE }
    case 'ended':
      return {
        state: {
          epoch: state.epoch + 1,
          driver: null,
          loaded: 'none',
          inPlace: false,
          dirty: false,
        },
        effect: NONE,
      }
    case 'clear': {
      const epoch = state.epoch + 1
      return {
        state: { ...state, epoch, loaded: 'none' },
        effect: { do: 'clear', epoch },
      }
    }
    case 'cleared':
      return { state: { ...state, inPlace: false, dirty: false }, effect: NONE }
  }
}
