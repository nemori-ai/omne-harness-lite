import { BROKEN } from './dispatch-plans.ts'
import { dispatchModel, startOf, type OfDriver, type World } from './dispatch-world.ts'

const model = dispatchModel(BROKEN.failureUnsaid)
let world: World = startOf(BROKEN.failureUnsaid)

export const doOfDriver = (act: OfDriver) => {
  world = model.ofDriver(world, act)
}
export const doOfWork = (act: 'fails') => {
  world = model.ofWork(world, act)
}
export const doOfOthers = (act: 'the wait takes it' | 'close the wait') => {
  world = model.ofOthers(world, act)
}

export const invItIsToldOnceAndNothingOwedIsLeftOut = () => model.broken(world) === ''
