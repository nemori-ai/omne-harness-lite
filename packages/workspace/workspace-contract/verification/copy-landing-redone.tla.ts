import {
  landingModel,
  START,
  type InCopy,
  type InSource,
  type Path,
  type World,
} from './landing-world.ts'
import { REDONE } from './landing-plans.ts'

const model = landingModel({ ...REDONE, stops: 0 })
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
export const doWrite = (at: Path) => {
  world = model.write(world, at, 'alone')
}
export const doWriteWhileThePersonDoes = (index: 2) => {
  world = model.writeWhilePersonDoes(world, index)
}
export const doUndo = (of: 0 | 1 | 2) => {
  world = model.undo(world, of)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
