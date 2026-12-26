import type { Answer, Refusal } from '@omne-harness/computer-contract'
import type { NotActed } from './acting.ts'

export type Refused = Extract<Answer<never>, { kind: 'refused' }>
export const refused = (refusal: Refusal): Refused => ({ kind: 'refused', refusal })

export const NOT_ACTED: Readonly<Record<NotActed['why'], Refusal>> = {
  held: { why: 'held' },
  full: { why: 'too-many-windows' },
  'look-first': { why: 'look-first' },
  closed: { why: 'closed' },
  gone: { why: 'closed' },
  locked: { why: 'locked', what: 'all' },
  'with-person': { why: 'with-person', token: null, window: null },
  halted: { why: 'cut-off' },
  busy: { why: 'busy', with: 'others' },
  dialog: { why: 'busy', with: 'dialog' },
  unclear: { why: 'busy', with: 'keys' },
  'no-record': { why: 'busy', with: 'record' },
}
