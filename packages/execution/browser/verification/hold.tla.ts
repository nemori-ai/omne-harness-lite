import { barredHold, type TabHold } from '@omne-harness/browser-contract/hold'
import {
  AGENT_HOLD,
  givenBackHold,
  givenHold,
  keptHold,
  lapsing,
  lockedHold,
  operable,
  takenBackHold,
  takenHold,
  unlockedHold,
} from '../src/hold.ts'

type Token = 't1' | 't2'

let hold: TabHold = AGENT_HOLD
/** The person pressed take over since the tab last came to them, and neither gave it back nor had it taken back. */
let pressed = false
let bad = false

const tokenOf = (held: TabHold) => (held.holder === 'person' ? held.token : null)

export const doGive = (token: Token) => {
  const result = givenHold(hold, token)
  if (result.kind === 'conflict') {
    if (tokenOf(hold) === null) bad = true
    return
  }
  if (tokenOf(hold) !== null || tokenOf(result.hold) !== token) bad = true
  if (result.hold.locked !== hold.locked || !barredHold(result.hold)) bad = true
  hold = result.hold
}

export const doTakeBack = (token: Token, answered: 0 | 1) => {
  const result = takenBackHold(hold, { token, answered: answered === 1 })
  if (result.kind === 'same') {
    if (hold.holder !== 'agent') bad = true
    return
  }
  if (result.kind === 'conflict') {
    if (tokenOf(hold) === token && !(hold.locked && answered === 0)) bad = true
    return
  }
  const stays = hold.holder === 'person' && hold.why === 'person' && answered === 0
  if (tokenOf(hold) !== token || (result.hold.holder === 'person') !== stays) bad = true
  if (result.hold.locked !== hold.locked) bad = true
  hold = result.hold
  if (!stays) pressed = false
}

export const doTake = () => {
  const { hold: next, cut } = takenHold(hold)
  if (cut === (hold.holder === 'person') || !operable(next)) bad = true
  if (tokenOf(next) !== tokenOf(hold)) bad = true
  hold = next
  pressed = true
  touched = true
}

export const doLock = () => {
  const { hold: next, cut } = lockedHold(hold)
  if (cut === barredHold(hold) || !next.locked || next.holder !== hold.holder) bad = true
  hold = next
}

export const doUnlock = () => {
  const next = unlockedHold(hold)
  if (next.locked || next.holder !== hold.holder) bad = true
  hold = next
}

export const doGiveBack = (card: 0 | 1 | 2) => {
  const waits = card === 2 ? 'yes' : 'no'
  const result = givenBackHold(hold, card === 0 ? null : { token: 't1', waits })
  if (result.kind === 'card-waits') {
    if (tokenOf(hold) === null || (tokenOf(hold) === 't1' && waits === 'no')) bad = true
    return
  }
  if (result.kind === 'ask') {
    if (tokenOf(hold) !== result.token || operable(result.hold)) bad = true
  } else if (barredHold(result.hold)) bad = true
  hold = result.hold
  pressed = false
}

/** The card of a tab nobody touched is being closed; what the person does meanwhile comes in between. */
let closing: string | null = null
let touched = false

export const doCloseCard = () => {
  if (closing !== null || !lapsing(hold) || hold.token === null) return
  closing = hold.token
  touched = false
}

export const doCardClosed = (closed: 0 | 1) => {
  const token = closing
  closing = null
  if (token === null || !lapsing(hold) || hold.token !== token || closed === 0) return
  hold = touched ? keptHold(hold) : AGENT_HOLD
  if (touched && (hold.holder === 'agent' || tokenOf(hold) !== null)) bad = true
  if (hold.holder === 'agent') pressed = false
}

/** What time does to a tab without a card: the lock stays, and nobody but the person takes it off. */
export const doLapse = () => {
  if (!lapsing(hold) || hold.token !== null) return
  if (hold.locked) bad = true
  hold = AGENT_HOLD
  pressed = false
}

export const invHoldTransitions = () => !bad
export const invOnlyAfterPressing = () => !operable(hold) || pressed
export const invLockShutsBoth = () => !hold.locked || (barredHold(hold) && !operable(hold))
/** Time never takes the tab out of the hands of a person who came while its card was being closed. */
export const invStaysWithWhoCame = () =>
  closing !== null || !touched || !pressed || hold.holder === 'person'
