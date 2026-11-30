import type { Refusal } from '@omne-harness/drb-contract'
import type { StoreAnswer, StoreRead } from './store.ts'

/** The four answers every operation of DRB uses. A refusal is a value, never a throw. */
export type Outcome<T> =
  | Readonly<{ kind: 'done'; value: T }>
  | Readonly<{ kind: 'refused'; refusal: Refusal }>
  | Readonly<{ kind: 'basis-unavailable'; reason: string }>
  | Readonly<{ kind: 'unknown' }>

export const done = <T>(value: T): Outcome<T> => ({ kind: 'done', value })
export const refused = (refusal: Refusal): Outcome<never> => ({ kind: 'refused', refusal })
export const unavailable = (reason: string): Outcome<never> => ({
  kind: 'basis-unavailable',
  reason,
})
export const UNKNOWN: Outcome<never> = { kind: 'unknown' }

/** What a commit that did not commit is to the caller: rolled back is not done, unknown stays unknown. */
export function uncommitted(
  answer: Exclude<StoreAnswer<unknown>, { kind: 'committed' }>,
): Outcome<never> {
  return answer.kind === 'rolled-back' ? unavailable('the DRB storage did not commit') : UNKNOWN
}

export const unread = (
  _read: Extract<StoreRead<unknown>, { kind: 'unavailable' }>,
): Outcome<never> => unavailable('the DRB storage cannot be read now')
