import { landingModel, type Path, type World } from './landing-world.ts'
import { HALF_GONE_BACK, halfThere } from './landing-plans.ts'

const model = landingModel(HALF_GONE_BACK)
let world: World = halfThere(HALF_GONE_BACK)

export const doInCopy = (act: 'take in early' | 'finish' | 'begin') => {
  world = model.inCopy(world, 'a', act)
}
export const doInSource = (act: 'settle' | 'bring p' | 'bring q' | 'close' | 'is gone') => {
  world = model.inSource(world, act)
}
export const doGoBack = (to: 'the mark' | 'where it went back from') => {
  world = model.goBack(world, to)
}
export const doMark = () => {
  world = model.markCopy(world)
}
export const doWrite = (at: Path) => {
  world = model.write(world, at, 'alone')
}
export const doUndo = (of: 1) => {
  world = model.undo(world, of)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
