// What becomes of the voice, over every order of events: LV-4, LV-12 and LV-13 on the device table itself.
import { IDLE, step, type DeviceEvent, type DeviceState } from '../src/model/device.ts'

const STEPS = 9

let state: DeviceState = IDLE
let micOpen = false
let keeping = false
let kept = false
let sent = 0
let turnCame = true
let steps = 0
let heardOutOfTurn = false
let lostUntold = false

function run(event: DeviceEvent, tellable: boolean) {
  if (steps >= STEPS) return
  const next = step(state, event)
  if (next.kind === 'unreachable') return
  steps += 1
  const hadKept = state.phase !== 'idle' && kept && sent === 0
  let told = false
  for (const effect of next.effects) {
    if (effect.kind === 'prepare') {
      kept = false
      sent = 0
    } else if (effect.kind === 'keep-voice') {
      keeping = kept = true
      if (!turnCame) heardOutOfTurn = true
    } else if (effect.kind === 'release-voice') sent += 1
    else if (effect.kind === 'close') keeping = false
    else if (effect.kind === 'stop-mic') micOpen = false
    else if (effect.kind === 'say') told = effect.unsent
  }
  state = next.state
  if (tellable && state.phase === 'idle' && hadKept && !told) lostUntold = true
}

export const press = () => run({ kind: 'press-call', request: 'r' }, false)
const opens = (busy: boolean) => {
  if (state.phase !== 'preparing' || micOpen) return
  micOpen = true
  turnCame = !busy
  run({ kind: 'mic-open', busy }, false)
}
export const micOpens = () => opens(false)
export const micOpensWhileBusy = () => opens(true)
export const offerMade = () => {
  if (micOpen) run({ kind: 'prepared', offer: 'o' }, false)
}
export const offerFails = () =>
  run({ kind: 'not-prepared', failure: { kind: 'offer-timeout' } }, true)
export const legComes = () => run({ kind: 'offer-reply', reply: { kind: 'leg', leg: 'l' } }, false)
export const refused = () =>
  run({ kind: 'offer-reply', reply: { kind: 'refused', notice: { kind: 'denied' } } }, true)
export const taken = () => {
  if (state.phase !== 'awaiting' || state.leg === null) return
  turnCame = true
  run({ kind: 'taken' }, false)
}
export const answered = () => {
  if (state.phase !== 'awaiting' || state.leg === null) return
  turnCame = true
  run({ kind: 'connected', answer: 'a', at: 1 }, false)
}
export const mediaUp = () => run({ kind: 'media-up' }, false)
export const mediaLost = () => run({ kind: 'media-lost' }, true)
export const serverLost = () => run({ kind: 'unreachable' }, true)
export const legEnds = () => run({ kind: 'ended', reason: { kind: 'expired' } }, true)
export const hangUp = () => run({ kind: 'hang-up' }, false)

export const invIdleHasNoMicrophone = () => state.phase !== 'idle' || (!micOpen && !keeping)
export const invShownIsHeard = () =>
  (state.phase !== 'idle' && state.voice !== 'closed') === keeping
export const invNobodyIsHeardOutOfTurn = () => !heardOutOfTurn
export const invSentAtMostOnce = () => sent <= 1
export const invLostIsTold = () => !lostUntold
