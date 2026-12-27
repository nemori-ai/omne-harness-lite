import { landingModel, type Path, type World } from './landing-world.ts'
import { BROKEN, landedOnce } from './landing-plans.ts'

const model = landingModel({ ...BROKEN.halfForgotten, stops: 0 })
let world: World = landedOnce(BROKEN.halfForgotten)

export const doEdit = (index: 2 | 3) => {
  world = model.edit(world, index)
}
export const doInCopy = (act: 'take in early' | 'finish' | 'begin' | 'rework') => {
  world = model.inCopy(world, 'a', act)
}
export const doInSource = (act: 'settle' | 'close' | 'stop' | 'stop waiting') => {
  world = model.inSource(world, act)
}
export const doWrite = (at: Path) => {
  world = model.write(world, at, 'alone')
}
export const doWriteWhileThePersonDoes = (index: 2 | 3) => {
  world = model.writeWhilePersonDoes(world, index)
}
export const doUndo = (of: 0) => {
  world = model.undo(world, of)
}

export const invNegativeControlBreaksAPromise = () => model.broken(world) === ''
