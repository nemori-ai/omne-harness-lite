import {
  landingModel,
  START,
  type InCopy,
  type InSource,
  type Path,
  type World,
} from './landing-world.ts'
import { RACED_TWICE } from './landing-plans.ts'

const model = landingModel(RACED_TWICE)
let world: World = START

export const doEdit = (index: 0 | 1 | 2) => {
  world = model.edit(world, index)
}
export const doInCopy = (act: InCopy) => {
  world = model.inCopy(world, 'a', act)
}
export const doInSource = (act: InSource) => {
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
