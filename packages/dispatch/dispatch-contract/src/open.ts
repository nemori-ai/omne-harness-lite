import type { Dispatch, DispatchState } from './values.ts'

export const OPEN_STATES: readonly DispatchState[] = ['accepted', 'started']
export const stopDue = ({ stop }: Pick<Dispatch, 'stop'>): boolean =>
  stop === 'requested' || stop === 'start-not-known'
export const isOpen = (dispatch: Pick<Dispatch, 'state'>): boolean =>
  OPEN_STATES.includes(dispatch.state)
