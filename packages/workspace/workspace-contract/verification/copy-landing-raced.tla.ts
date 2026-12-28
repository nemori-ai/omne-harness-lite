import { landingModel, type Path, type World } from './landing-world.ts'
import { RACED_TWICE, madeFirst } from './landing-plans.ts'

const model = landingModel(RACED_TWICE)
let world: World = madeFirst(RACED_TWICE)

export const doEdit = (index: 1 | 2) => {
  world = model.edit(world, index)
}
export const doInCopy = (act: 'finish' | 'begin') => {
  world = model.inCopy(world, 'a', act)
}
export const doInSource = (act: 'settle' | 'close' | 'stop') => {
  world = model.inSource(world, act)
}
export const doWrite = (at: Path, how: 'alone' | 'and stop') => {
  world = model.write(world, at, how)
}
export const doWriteWhileThePersonDoes = (index: 1 | 2) => {
  world = model.writeWhilePersonDoes(world, index)
}
export const doUndo = (of: 0) => {
  world = model.undo(world, of)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
