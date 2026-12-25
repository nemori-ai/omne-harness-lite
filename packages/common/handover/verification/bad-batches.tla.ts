import { heardWith, type HeardBatch } from '../src/batches.ts'

/** Remembers only who was heard last: a batch sent again after another window's is done twice. */
let heard: readonly HeardBatch[] = []
let used = { a: false, b: false }
let bad = false

export const doArrive = (by: 'a' | 'b') => {
  const now = heardWith(heard.slice(0, 1), { by, number: 1 })
  if (now === undefined) return
  if (used[by]) bad = true
  used = { ...used, [by]: true }
  heard = now
}

export const invNegativeControlDetectsAForgottenSender = () => !bad
