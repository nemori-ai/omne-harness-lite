import { Liveness } from '../src/daemon-liveness.ts'

let clock = 0
const liveness = new Liveness({ everyMs: 1000, unanswered: 2 }, () => clock)

let slot1Ready = false
let lastActionWasReady = false
let steps = 0

export const doReady = () => {
  if (steps >= 6) return
  steps += 1
  liveness.ready(1)
  slot1Ready = true
  lastActionWasReady = true
}

export const doAnswered = () => {
  if (steps >= 6 || !slot1Ready) return
  steps += 1
  liveness.answered(1)
  lastActionWasReady = false
}

export const doTick = () => {
  if (steps >= 6) return
  steps += 1
  clock += 1000
  liveness.tick()
  lastActionWasReady = false
}

export const doFell = () => {
  if (steps >= 6 || !slot1Ready) return
  steps += 1
  liveness.fell(1)
  slot1Ready = false
  lastActionWasReady = false
}

export const invServesImmediatelyAfterReady = () => !lastActionWasReady || liveness.serves(1)
