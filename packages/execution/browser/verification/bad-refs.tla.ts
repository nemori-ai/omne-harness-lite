import { tabIdOf, tabNameOf } from '../src/refs.ts'

let bad = false
let steps = 0

export const doBadTab = (generation: number, serial: number) => {
  if (steps >= 2) return
  steps += 1
  const id = tabIdOf('abc', generation, serial)
  if (tabNameOf(id) === undefined) bad = true
}

export const invNegativeControlDetectsUnvalidatedCounts = () => !bad
