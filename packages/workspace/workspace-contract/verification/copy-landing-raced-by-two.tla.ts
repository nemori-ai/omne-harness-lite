import { landingModel, type Path, type World } from './landing-world.ts'
import { RACED_TWICE, madeFirst } from './landing-plans.ts'

const model = landingModel(RACED_TWICE)
let world: World = madeFirst(RACED_TWICE)

export const doEdit = (index: 1 | 2) => {
  world = model.edit(world, index)
}
export const doInCopy = (act: 'take in early' | 'finish' | 'begin') => {
  world = model.inCopy(world, 'a', act)
}
export const doInSource = (act: 'settle' | 'close' | 'stop') => {
  world = model.inSource(world, act)
}
export const doWrite = (at: Path, how: 'alone' | 'and stop') => {
  world = model.write(world, at, how)
}
export const doWriteWhileTwoDo = (how: 'alone' | 'and stop') => {
  world = model.writeWhileTwoDo(world, 'p', how)
}
export const doUndo = (of: 0 | 1) => {
  world = model.undo(world, of)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
