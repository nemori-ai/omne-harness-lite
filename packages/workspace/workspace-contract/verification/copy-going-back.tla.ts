import { landingModel, type Path, type World } from './landing-world.ts'
import { GOES_BACK, madeFirst } from './landing-plans.ts'

const model = landingModel({ ...GOES_BACK, stops: 0 })
let world: World = madeFirst(GOES_BACK)

export const doEdit = (index: 1) => {
  world = model.edit(world, index)
}
export const doInCopy = (act: 'take in early' | 'finish' | 'begin') => {
  world = model.inCopy(world, 'a', act)
}
export const doInSource = (act: 'settle' | 'close' | 'stop') => {
  world = model.inSource(world, act)
}
export const doWrite = (at: Path) => {
  world = model.write(world, at, 'alone')
}
export const doUndo = (of: 0 | 1) => {
  world = model.undo(world, of)
}
export const doGoBack = () => {
  world = model.goBack(world)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
