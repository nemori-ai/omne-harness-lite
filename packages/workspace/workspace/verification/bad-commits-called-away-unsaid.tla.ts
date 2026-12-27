import { commitsModel, START, type OfLanding, type World } from './commits-world.ts'
import { BROKEN } from './commits-plans.ts'

const model = commitsModel(BROKEN.calledAwayUnsaid)
let world: World = START

export const doOfLine = (
  act: 'says it is done' | 'asks how far it is' | 'goes on working' | 'ran the check',
) => {
  world = model.ofLine(world, 'a', act)
}
export const doOfLanding = (act: OfLanding) => {
  world = model.ofLanding(world, act)
}
export const doOfOthers = (act: 'time is up' | 'tell' | 'the round of a is taken for over') => {
  world = model.ofOthers(world, act)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
