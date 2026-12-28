import { landingModel, type Path, type World } from './landing-world.ts'
import { REDONE, landedOnce } from './landing-plans.ts'

const model = landingModel({ ...REDONE, stops: 0 })
let world: World = landedOnce(REDONE)

export const doEdit = (index: 2) => {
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
export const doWriteWhileThePersonDoes = (index: 2) => {
  world = model.writeWhilePersonDoes(world, index)
}
export const doUndo = (of: 0 | 1 | 2) => {
  world = model.undo(world, of)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
