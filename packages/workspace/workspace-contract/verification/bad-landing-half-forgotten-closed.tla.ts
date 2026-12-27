import { landingModel, START, type Path, type World } from './landing-world.ts'
import { BROKEN } from './landing-plans.ts'

const model = landingModel({ ...BROKEN.halfForgottenClosed, stops: 0 })
let world: World = START

export const doEdit = (index: 0 | 1) => {
  world = model.edit(world, index)
}
export const doInCopy = (act: 'take in early' | 'finish' | 'begin' | 'discard' | 'bring back') => {
  world = model.inCopy(world, 'a', act)
}
export const doInSource = (act: 'settle' | 'bring p' | 'bring q' | 'close') => {
  world = model.inSource(world, act)
}
export const doWrite = (at: Path) => {
  world = model.write(world, at, 'alone')
}
export const doUndo = (of: 0 | 1) => {
  world = model.undo(world, of)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
