import { BROKEN_HANDING, handingModel, START, type World } from './handing-world.ts'

const model = handingModel(BROKEN_HANDING.countsAnyChange)
let world: World = START

export const doTouch = () => {
  world = model.touch(world)
}
export const doTell = () => {
  world = model.tell(world)
}
export const doUndo = (outcome: 'through' | 'hangs together' | 'stops midway' | 'stops unseen') => {
  world = model.undo(world, outcome)
}
export const doGive = (line: 'one' | 'bee') => {
  world = model.give(world, line)
}
export const doEndRound = (line: 'one' | 'bee', takesItOut: boolean) => {
  world = model.endRound(world, line, takesItOut)
}
export const doLeave = (line: 'one' | 'bee') => {
  world = model.leave(world, line)
}

export const invNegativeControlBreaksAPromise = () => model.broken(world) === ''
