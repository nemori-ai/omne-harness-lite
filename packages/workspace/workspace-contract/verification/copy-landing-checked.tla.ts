import { landingModel, START, type Path, type World } from './landing-world.ts'
import { TWO_BREAK } from './landing-plans.ts'

const model = landingModel({ ...TWO_BREAK, races: 0, undoings: 0 })
let world: World = START

export const doEdit = (index: 0 | 1 | 2) => {
  world = model.edit(world, index)
}
export const doInCopy = (who: 'a' | 'b', act: 'take in early' | 'finish' | 'begin' | 'rework') => {
  world = model.inCopy(world, who, act)
}
export const doInSource = (act: 'settle' | 'close' | 'stop' | 'stop waiting') => {
  world = model.inSource(world, act)
}
export const doWrite = (at: Path) => {
  world = model.write(world, at, 'alone')
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
