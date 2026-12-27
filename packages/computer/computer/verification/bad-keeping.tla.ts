import { NO_ROW } from '../src/keeping.ts'

type Row = 'null' | 'theirs'
/** As it was: each who has the window writes for itself, and takes for granted that nobody else does. */
type Writer = { wanted: Row; disk: Row; waits: boolean }
let disk: Row = 'theirs'
let first: Writer = { wanted: NO_ROW, disk: 'theirs', waits: false }
let second: Writer | null = null
let steps = 0

function writes(one: Writer, well: boolean): Writer {
  if (one.wanted === one.disk) return one
  if (!well) return { ...one, waits: true }
  disk = one.wanted
  return { ...one, disk: one.wanted, waits: false }
}
const take = () => {
  if (steps >= 5) return false
  steps += 1
  return true
}
export const doClosedIsWritten = (well: boolean) => {
  if (take()) first = writes(first, well)
}
export const doIsTakenAgain = () => {
  if (second === null && take()) second = { wanted: 'theirs', disk: NO_ROW, waits: false }
}
export const doTakenIsWritten = (well: boolean) => {
  if (second !== null && take()) second = writes(second, well)
}

export const invNegativeControlDetectsTwoWhoWriteOneRow = () =>
  second === null || second.disk !== second.wanted || disk === second.wanted
