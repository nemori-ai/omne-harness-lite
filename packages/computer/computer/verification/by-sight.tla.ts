import { asksPerson, isBarredAfter, type Came } from '../src/sight-first.ts'

let isBarred = false
/** What an onlooker knows without asking the window: one way was refused, and sight was not tried since nor spoken of. */
let owes = false
let sentBack = 0
let bad = false

export const doActs = (came: Came) => {
  isBarred = isBarredAfter(isBarred, came)
  if (came === 'neither') return
  owes = came === 'refused-one-way'
  if (owes) sentBack = 0
}
export const doAsksForThePerson = () => {
  const { goes, isBarred: after } = asksPerson(isBarred)
  isBarred = after
  if (goes === owes) bad = true
  if (!goes) sentBack += 1
  owes = false
}

export const invOnlyOneWhoHasNotTriedIsSentBack = () => !bad
export const invNobodyIsSentBackTwiceForOneRefusal = () => sentBack <= 1
export const invTheWindowKnowsWhatAnOnlookerDoes = () => isBarred === owes
