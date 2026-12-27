import { landingModel, START, type Path, type World } from './landing-world.ts'
import { BROKEN } from './landing-plans.ts'

const model = landingModel({ ...BROKEN.ownTakenForTheirs, races: 0, undoings: 0, landings: 1 })
let world: World = START

export const doEdit = (index: 0 | 1 | 2) => {
  world = model.edit(world, index)
}
export const doInCopy = (act: 'take in early' | 'rename' | 'finish' | 'begin' | 'rework') => {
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

export const invEveryPromiseHolds = () => model.broken(world) === ''
