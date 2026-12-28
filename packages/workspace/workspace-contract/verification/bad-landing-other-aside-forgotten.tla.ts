import { landingModel, START, type Path, type World } from './landing-world.ts'
import { BROKEN } from './landing-plans.ts'

const model = landingModel(BROKEN.otherAsideForgotten)
let world: World = START

export const doEdit = (index: 0 | 1 | 2) => {
  world = model.edit(world, index)
}
export const doInCopy = (act: 'take in early' | 'finish' | 'begin' | 'rework') => {
  world = model.inCopy(world, 'a', act)
}
export const doInSource = (act: 'settle' | 'close' | 'stop' | 'stop waiting') => {
  world = model.inSource(world, act)
}
export const doWrite = (at: Path, how: 'alone' | 'and stop') => {
  world = model.write(world, at, how)
}
export const doWriteWhileTwoDo = (how: 'alone' | 'and stop') => {
  world = model.writeWhileTwoDo(world, 'p', how)
}

export const invNegativeControlBreaksAPromise = () => model.broken(world) === ''
