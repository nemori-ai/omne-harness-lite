import { isBarredAfter, type Came } from '../src/sight-first.ts'

// One who asks for the person is sent back until sight was tried, also for what only the person can do.
const stubborn = (isBarred: boolean) => ({ goes: !isBarred, isBarred })

let isBarred = false
let sentBack = 0

export const doActs = (came: Came) => {
  isBarred = isBarredAfter(isBarred, came)
  if (came === 'refused-one-way') sentBack = 0
}
export const doAsksForThePerson = () => {
  if (sentBack > 1) return
  const { goes, isBarred: after } = stubborn(isBarred)
  isBarred = after
  if (!goes) sentBack += 1
}

export const invNegativeControlDetectsOneWhoIsKeptFromThePerson = () => sentBack <= 1
