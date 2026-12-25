import { cutWord, heardWord, NOTHING_OWED, type Word } from '../src/word.ts'

/** Tells an agent of the tab that came back only when it is known to have heard of the taking. */
let word: Word = cutWord('taken')
let held = true
let waits = false

export const doLand = () => {
  waits = true
}

export const doAnswer = () => {
  if (waits) word = heardWord(word, 'taken', true)
}

export const doGiveBack = () => {
  if (!held) return
  held = false
  word = word.interrupted ? cutWord('returned') : NOTHING_OWED
}

export const invNegativeControlDetectsAnAgentLeftWaiting = () =>
  held || word.owed !== null || !waits
