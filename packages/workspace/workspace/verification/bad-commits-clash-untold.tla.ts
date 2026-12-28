import { commitsModel, START, type OfLanding, type OfLine, type World } from './commits-world.ts'
import { BROKEN } from './commits-plans.ts'

const model = commitsModel(BROKEN.clashUntold)
let world: World = START

export const doOfLine = (act: OfLine) => {
  world = model.ofLine(world, 'a', act)
}
export const doOfLanding = (act: OfLanding) => {
  world = model.ofLanding(world, act)
}
export const doOfOthers = (act: 'tell') => {
  world = model.ofOthers(world, act)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
