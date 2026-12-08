import type { ComponentType } from 'react'

/** The session a call belongs to, as the page holds it. */
export type CallPlace = Readonly<{ tenant: string; session: string }>

/** What the call of a session holds on the page now: nothing, a word on how the last one went, a call being made, or one on. */
export type CallStanding = 'none' | 'notice' | 'pending' | 'call'

/** Where a cell is drawn: on the bar above the composer, or on the stage that takes the column. */
export type CallCellProps = CallPlace & Readonly<{ at: 'bar' | 'stage' }>

/** What the domain of calls fills the page's three places with; each cell is the call's own and reads no session. */
export type SessionCallFace = Readonly<{
  subscribe(place: CallPlace, listener: () => void): () => void
  standing(place: CallPlace): CallStanding
  Entry: ComponentType<CallPlace>
  Status: ComponentType<CallCellProps>
  Waits: ComponentType<CallCellProps>
  Sources: ComponentType<CallCellProps>
  Mute: ComponentType<CallCellProps>
  HangUp: ComponentType<CallCellProps>
}>

export const CALL_FOCUS_KEY = 'omne.session.call-focus'

/** Whether calls open on the stage on this device; a store that cannot be read means the conversation. */
export function readCallFocus(store: () => Storage): boolean {
  try {
    return store().getItem(CALL_FOCUS_KEY) === 'stage'
  } catch {
    return false
  }
}

/** Remembers the choice on this device; a store that cannot be written keeps it for this page only. */
export function writeCallFocus(store: () => Storage, staged: boolean): void {
  try {
    store().setItem(CALL_FOCUS_KEY, staged ? 'stage' : 'conversation')
  } catch {
    return
  }
}
