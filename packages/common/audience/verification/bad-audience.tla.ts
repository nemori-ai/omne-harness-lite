import { PICTURES_AHEAD } from '../src/index.ts'

type Picture = Readonly<{ number: number; alone: boolean }>
/** Whoever falls behind loses the oldest picture and simply goes on with the rest. */
const queued = (told: readonly Picture[], next: Picture): readonly Picture[] =>
  told.length >= PICTURES_AHEAD ? [...told.slice(1), next] : [...told, next]

let told: readonly Picture[] = []
let made = 0
let shows = 0
let bad = false

export const doPicture = () => {
  if (made >= 5) return
  made += 1
  told = queued(told, { number: made, alone: made === 1 })
}
export const doTakes = () => {
  const [next, ...rest] = told
  if (next === undefined) return
  if (!next.alone && shows !== next.number - 1) bad = true
  shows = next.number
  told = rest
}

export const invNegativeControlDetectsAPictureThatCannotBeDrawn = () => !bad
