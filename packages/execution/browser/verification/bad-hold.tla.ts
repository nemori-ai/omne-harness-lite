import type { TabHold } from '@omne-harness/browser-contract/hold'
import { AGENT_HOLD, givenHold, lockedHold, unlockedHold } from '../src/hold.ts'

/** A hand-off that takes the lock off: the agent opens what the person shut. */
let hold: TabHold = AGENT_HOLD
let shut = false

export const doLock = () => {
  hold = lockedHold(hold).hold
  shut = true
}

export const doGive = () => {
  const given = givenHold(hold, 't1')
  if (given.kind === 'moved') hold = unlockedHold(given.hold)
}

export const invNegativeControlDetectsALockTheAgentTookOff = () => !shut || hold.locked
