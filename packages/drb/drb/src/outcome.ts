import type { AdjustResult, Outcome } from '@omne-harness/drb-contract'
import type { Refusal } from '@omne-harness/drb-contract'
import type { StoreAnswer, StoreRead } from './store.ts'

export const done = <T>(value: T): Outcome<T> => ({ kind: 'done', value })
export const refused = (refusal: Refusal): Outcome<never> => ({ kind: 'refused', refusal })
export const unavailable = (reason: string): Outcome<never> => ({
  kind: 'basis-unavailable',
  reason,
})
export function adjustRefused({
  refusal,
  current,
  through,
}: Extract<AdjustResult, { kind: 'refused' }>): Outcome<never> {
  const detail = {
    ...(current === undefined ? {} : { current }),
    ...(through === undefined ? {} : { through }),
  }
  return refused({ ...refusal, detail })
}
export const UNKNOWN: Outcome<never> = { kind: 'unknown' }

/** What a commit that did not commit is to the caller: rolled back is not done, unknown stays unknown. */
export function uncommitted(
  answer: Exclude<StoreAnswer<unknown>, { kind: 'committed' }>,
): Outcome<never> {
  if (answer.kind === 'unknown') return UNKNOWN
  const { said, lasting } = answer
  const reason = `the DRB storage did not commit${said === undefined ? '' : `: ${said}`}`
  return { kind: 'basis-unavailable', reason, ...(lasting === true ? { lasting } : {}) }
}

export const unread = (
  _read: Extract<StoreRead<unknown>, { kind: 'unavailable' }>,
): Outcome<never> => unavailable('the DRB storage cannot be read now')
