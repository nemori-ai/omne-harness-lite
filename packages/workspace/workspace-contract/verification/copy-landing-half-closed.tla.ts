import { landingModel, type Path, type World } from './landing-world.ts'
import { HALF_CLOSED, halfThere } from './landing-plans.ts'

const model = landingModel(HALF_CLOSED)
let world: World = halfThere(HALF_CLOSED)

export const doInCopy = (act: 'take in early' | 'finish' | 'begin' | 'discard' | 'bring back') => {
  world = model.inCopy(world, 'a', act)
}
export const doInSource = (act: 'settle' | 'bring p' | 'bring q' | 'close') => {
  world = model.inSource(world, act)
}
export const doWrite = (at: Path) => {
  world = model.write(world, at, 'alone')
}
export const doUndo = (of: 1) => {
  world = model.undo(world, of)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
