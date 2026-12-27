import {
  landingModel,
  START,
  type InCopy,
  type InSource,
  type Path,
  type World,
} from './landing-world.ts'
import { GOES_BACK } from './landing-plans.ts'

const model = landingModel({ ...GOES_BACK, stops: 0 })
let world: World = START

export const doEdit = (index: 0 | 1) => {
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
export const doUndo = (of: 0 | 1) => {
  world = model.undo(world, of)
}
export const doMark = () => {
  world = model.markCopy(world)
}
export const doGoBack = () => {
  world = model.goBack(world)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
