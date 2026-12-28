import { BROKEN } from './dispatch-plans.ts'
import { dispatchModel, startOf, type OfDriver, type World } from './dispatch-world.ts'

const model = dispatchModel(BROKEN.takenForUnstarted)
let world: World = startOf(BROKEN.takenForUnstarted)

export const doOfDriver = (act: OfDriver) => {
  world = model.ofDriver(world, act)
}
export const doOfWork = (act: 'is made late' | 'stops') => {
  world = model.ofWork(world, act)
}
export const doOfOthers = (act: 'withdraw') => {
  world = model.ofOthers(world, act)
}

export const invWhatIsTakenBackStopsAndIsToldAsItIs = () => model.broken(world) === ''
