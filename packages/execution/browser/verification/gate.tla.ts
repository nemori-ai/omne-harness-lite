import type { TabHold } from '@omne-harness/browser-contract/hold'
import {
  AGENT_HOLD,
  epochAfter,
  givenBackHold,
  inHand,
  lockedHold,
  takenHold,
  unlockedHold,
} from '../src/hold.ts'

/** A turn of the agent of several commands, and a person who turns the tab over between any two of them. */
let hold: TabHold = AGENT_HOLD
let epoch = 0
let turnEpoch = 0
let working = false
let cut = false
let bad = false

const move = (next: TabHold) => {
  epoch = epochAfter(epoch, hold, next)
  hold = next
}

export const doBegin = () => {
  if (working) return
  working = true
  cut = false
  turnEpoch = epoch
}

export const doWrite = () => {
  if (!working) return
  const passes = inHand({ hold, epoch, turnEpoch })
  const agents = hold.holder === 'agent' && !hold.locked
  if (passes !== (agents && !cut)) bad = true
  // One command that is refused ends the turn.
  if (!passes) working = false
}

export const doEnd = () => {
  working = false
}

const turnOver = (next: TabHold) => {
  if (epoch >= 3) return
  if (working && hold.holder === 'agent' && !hold.locked && next !== hold)
    cut = cut || next.holder === 'person' || next.locked
  move(next)
}

export const doTake = () => turnOver(takenHold(hold).hold)
export const doLock = () => turnOver(lockedHold(hold).hold)
export const doUnlock = () => turnOver(unlockedHold(hold))
export const doGiveBack = () => {
  const back = givenBackHold(hold, null)
  if (back.kind === 'returned') turnOver(back.hold)
}

/** A command passes exactly while the tab is the agent's and never left it in this turn. */
export const invCutOffForGood = () => !bad
