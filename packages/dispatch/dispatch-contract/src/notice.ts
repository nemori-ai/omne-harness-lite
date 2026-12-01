import type { Dispatch, Notice } from './values.ts'

/** What the teller of the outside answered when the event of a dispatch was handed to it. */
export type ReportsAnswer =
  | Readonly<{ kind: 'taken' }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable' | 'unknown' }>

export function noticeDue(dispatch: Pick<Dispatch, 'notice'>): boolean {
  return dispatch.notice === 'pending'
}

/** Taken and refused settle what is owed; refused is not retried. Unavailable and unknown leave it owed for the next pass. */
export function settleNotice(answer: ReportsAnswer): Exclude<Notice, 'pending'> | null {
  if (answer.kind === 'taken' || answer.kind === 'refused') return answer.kind
  return null
}
