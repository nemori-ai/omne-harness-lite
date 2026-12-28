import { landingModel, START, type Path, type World } from './landing-world.ts'
import { BROKEN } from './landing-plans.ts'

const model = landingModel(BROKEN.baseStays)
let world: World = START

export const doEdit = (index: 0 | 1) => {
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
export const doUndo = (of: 0 | 1) => {
  world = model.undo(world, of)
}
export const doMark = () => {
  world = model.markCopy(world)
}
export const doGoBack = () => {
  world = model.goBack(world)
}

export const invNegativeControlBreaksAPromise = () => model.broken(world) === ''
