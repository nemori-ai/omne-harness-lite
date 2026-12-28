import { landingModel, START, type Path, type World } from './landing-world.ts'
import { RESPELLED } from './landing-plans.ts'

const model = landingModel({ ...RESPELLED, landings: 1, undoings: 1, races: 0 })
let world: World = START

export const doEdit = (index: 0 | 1 | 2) => {
  world = model.edit(world, index)
}
export const doInCopy = (act: 'take in early' | 'rename' | 'finish' | 'begin' | 'rework') => {
  world = model.inCopy(world, 'a', act)
}
export const doInSource = (act: 'settle' | 'close' | 'stop') => {
  world = model.inSource(world, act)
}
export const doWrite = (at: Path, how: 'alone' | 'and stop') => {
  world = model.write(world, at, how)
}
export const doUndo = (of: 0) => {
  world = model.undo(world, of)
}

export const invEveryPromiseHolds = () => model.broken(world) === ''
