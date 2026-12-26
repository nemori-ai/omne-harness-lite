import { heardWith, type HeardBatch } from '../src/batches.ts'

type Sender = 'a' | 'b'

/** Two windows of the person at one tab. Each sends a batch until it knows its fate, then the next. */
let heard: readonly HeardBatch[] = []
let next = { a: 1, b: 1 }
let lost = { a: 0, b: 0 }
let used = { a: 0, b: 0 }
let twice = false
let skipped = false

const arrive = (by: Sender) => {
  const now = heardWith(heard, { by, number: next[by] })
  if (now === undefined) {
    if (used[by] < next[by]) skipped = true
    return
  }
  if (used[by] >= next[by]) twice = true
  used = { ...used, [by]: next[by] }
  heard = now
}

export const doSendAndHear = (by: Sender) => {
  if (next[by] > 2) return
  arrive(by)
  next = { ...next, [by]: next[by] + 1 }
  lost = { ...lost, [by]: 0 }
}

/** The batch arrives and the answer does not: it goes again under its number. */
export const doSendAndLoseTheAnswer = (by: Sender) => {
  if (next[by] > 2 || lost[by] >= 2) return
  arrive(by)
  lost = { ...lost, [by]: lost[by] + 1 }
}

export const invDoneOnce = () => !twice
export const invNoneTakenForOld = () => !skipped
