import { landingModel, START, type Path, type World } from './landing-world.ts'
import { BROKEN } from './landing-plans.ts'

const model = landingModel(BROKEN.newNameTakenForOld)
const brought = model.inCopy(model.edit(START, 0), 'a', 'take in early')
let world: World = model.inCopy(brought, 'a', 'rename')

export const doEdit = (index: 1 | 2) => {
  world = model.edit(world, index)
}
export const doInCopy = (act: 'take in early' | 'finish' | 'begin' | 'rework') => {
  world = model.inCopy(world, 'a', act)
}
export const doInSource = (act: 'settle' | 'cannot go on' | 'close' | 'stop waiting') => {
  world = model.inSource(world, act)
}
export const doWrite = (at: Path) => {
  world = model.write(world, at, 'alone')
}
export const doUndo = (of: 0) => {
  world = model.undo(world, of)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
