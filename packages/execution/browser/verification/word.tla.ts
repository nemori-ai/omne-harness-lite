import { backWord, cutWord, heardWord, NOTHING_OWED, type Word } from '../src/word.ts'

/** The person takes a tab and gives it back; one word at a time is on its way, and its answer may be lost. */
let word: Word = NOTHING_OWED
let held = false
let turns = 0
let sent: string | null = null
let landed = false
let waits = false

export const doTake = () => {
  if (held || turns >= 2) return
  turns += 1
  held = true
  word = cutWord(`taken ${String(turns)}`)
}

export const doGiveBack = () => {
  if (!held) return
  held = false
  word = backWord(word, `returned ${String(turns)}`)
}

export const doSend = () => {
  if (sent !== null || word.owed === null) return
  sent = word.owed
  landed = false
}

export const doLand = () => {
  if (sent === null || landed) return
  landed = true
  waits = sent === 'taken 1' || sent === 'taken 2'
}

export const doAnswer = (arrives: 0 | 1) => {
  if (sent === null || !landed) return
  if (arrives === 1) word = heardWord(word, sent, true)
  sent = null
}

/** With nothing left to say, an agent whose tab came back does not wait for it. */
export const invWokenOnceBack = () => held || sent !== null || word.owed !== null || !waits
