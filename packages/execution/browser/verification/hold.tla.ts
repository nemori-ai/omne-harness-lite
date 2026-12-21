import type { TabHold } from '@omne-harness/execution-environment-contract'
import {
  AGENT_HOLD,
  givenBackHold,
  givenHold,
  hiddenHold,
  personHiddenHold,
  shownHold,
  takenBackHold,
} from '../src/hold.ts'

type Token = 't1' | 't2'

let hold: TabHold = AGENT_HOLD
let bad = false
let steps = 0

export const doGive = (token: Token) => {
  if (steps >= 6) return
  steps += 1
  const before = hold
  const result = givenHold(hold, token)
  if (result.kind === 'conflict') {
    if (!(before.holder === 'person' && before.token !== null)) bad = true
    return
  }
  if (before.holder === 'person' && before.token !== null) bad = true
  if (result.hold.holder !== 'person') bad = true
  hold = result.hold
}

export const doTakeBack = (token: Token) => {
  if (steps >= 6) return
  steps += 1
  const before = hold
  const result = takenBackHold(hold, token)
  if (result.kind === 'same') {
    if (before.holder !== 'agent') bad = true
    return
  }
  if (result.kind === 'conflict') {
    if (!(before.holder === 'person' && before.token !== token)) bad = true
    return
  }
  if (before.holder !== 'person' || before.token !== token) bad = true
  if (result.hold.holder !== 'agent') bad = true
  if (result.hide !== (before.window === 'shown')) bad = true
  hold = result.hold
}

export const doShow = (success: 0 | 1) => {
  if (steps >= 6) return
  steps += 1
  const before = hold
  const { held, shown } = shownHold(before)
  if (held.holder !== 'person') bad = true
  if (shown.holder !== 'person' || shown.window !== 'shown') bad = true
  if (before.holder === 'person' && before.why === 'card' && held.why !== 'card') bad = true
  hold = success === 1 ? shown : before
}

export const doHide = () => {
  if (steps >= 6) return
  steps += 1
  const before = hold
  const result = hiddenHold(hold)
  if (result.hide !== (before.holder === 'person' && before.window === 'shown')) bad = true
  if (result.hold.holder !== before.holder) bad = true
  if (result.hold.holder === 'person' && result.hold.window !== 'hidden') bad = true
  hold = result.hold
}

export const doGiveBack = (kind: 0 | 1 | 2 | 3) => {
  if (steps >= 6) return
  steps += 1
  const before = hold
  const card =
    kind === 0
      ? null
      : kind === 1
        ? { token: 't1', waits: 'no' as const }
        : kind === 2
          ? { token: 't1', waits: 'yes' as const }
          : { token: 't2', waits: 'no' as const }
  const result = givenBackHold(hold, card)
  if (result.kind === 'ask') {
    if (!(before.holder === 'person' && before.token !== null && card === null)) bad = true
    return
  }
  if (result.kind === 'card-waits') {
    if (
      !(
        before.holder === 'person' &&
        before.token !== null &&
        card !== null &&
        (card.token !== before.token || card.waits !== 'no')
      )
    )
      bad = true
    return
  }
  if (result.hold.holder !== 'agent') bad = true
  if (result.hide !== (before.holder === 'person' && before.window === 'shown')) bad = true
  if (result.used !== (before.holder === 'person')) bad = true
  hold = result.hold
}

export const doPersonHidden = () => {
  if (steps >= 6) return
  steps += 1
  const before = hold
  const next = personHiddenHold(hold)
  if (next.holder !== before.holder) bad = true
  if (next.holder === 'person' && next.window !== 'hidden') bad = true
  hold = next
}

export const invHoldTransitionsKeepOwnershipAndWindow = () =>
  !bad &&
  (hold.holder !== 'person' ||
    ((hold.window === 'hidden' || hold.window === 'shown') &&
      (hold.why !== 'card' || hold.token.length > 0)))
