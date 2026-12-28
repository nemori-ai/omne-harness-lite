import { landingModel, START, type Path, type World } from './landing-world.ts'
import { BROKEN } from './landing-plans.ts'

const model = landingModel(BROKEN.removedAgainBlindly)
const written = model.edit(model.inCopy(model.edit(START, 0), 'a', 'take in early'), 1)
const asked = model.inCopy(model.inCopy(written, 'a', 'remove'), 'a', 'finish')
const begun = model.inSource(model.inCopy(asked, 'a', 'begin'), 'settle')
let world: World = model.inSource(model.write(begun, 'q', 'alone'), 'cannot go on')

export const doEdit = (index: 2) => {
  world = model.edit(world, index)
}
export const doInCopy = (act: 'take in early' | 'finish' | 'begin' | 'rework') => {
  world = model.inCopy(world, 'a', act)
}
export const doInSource = (act: 'settle' | 'close' | 'stop waiting') => {
  world = model.inSource(world, act)
}
export const doWrite = (at: Path) => {
  world = model.write(world, at, 'alone')
}
export const doUndo = (of: 0 | 1) => {
  world = model.undo(world, of)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
