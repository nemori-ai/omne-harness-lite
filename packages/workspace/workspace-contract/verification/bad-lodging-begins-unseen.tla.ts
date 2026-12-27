import { BROKEN, lodgingModel, START, type World, type WorkerName } from './lodging-world.ts'

const model = lodgingModel(BROKEN.beginsUnseen)
let world: World = START

export const doEdit = () => {
  world = model.edit(world)
}
export const doLand = () => {
  world = model.land(world)
}
export const doClose = () => {
  world = model.close(world)
}
export const doBegin = (name: WorkerName, doing: 'take it away' | 'bring it back' | 'close it') => {
  world = model.begin(world, name, doing)
}
export const doGoOn = (name: WorkerName) => {
  world = model.goOn(world, name)
}
export const doStop = (name: WorkerName) => {
  world = model.stop(world, name)
}
export const doWait = () => {
  world = model.later(world)
}

export const doBeginRound = (name: WorkerName) => {
  world = model.beginRound(world, name)
}

export const invNegativeControlBreaksAPromise = () => model.broken(world) === ''
