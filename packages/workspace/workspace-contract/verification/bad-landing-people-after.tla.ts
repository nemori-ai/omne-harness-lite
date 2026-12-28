import { landingModel, type Path, type World } from './landing-world.ts'
import { BROKEN, madeFirst } from './landing-plans.ts'

const model = landingModel(BROKEN.peopleAfter)
let world: World = madeFirst(BROKEN.peopleAfter)

export const doEdit = (index: 2) => {
  world = model.edit(world, index)
}
export const doInCopy = (act: 'take in early' | 'finish' | 'begin' | 'rework') => {
  world = model.inCopy(world, 'a', act)
}
export const doInSource = (act: 'settle' | 'close' | 'stop' | 'stop waiting') => {
  world = model.inSource(world, act)
}
export const doWrite = (at: Path, how: 'alone' | 'and stop') => {
  world = model.write(world, at, how)
}
export const doWriteWhileThePersonDoes = (index: 2) => {
  world = model.writeWhilePersonDoes(world, index)
}
export const doUndo = (of: 0 | 1) => {
  world = model.undo(world, of)
}

export const invNegativeControlBreaksAPromise = () => model.broken(world) === ''
