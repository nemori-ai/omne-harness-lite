import { IN_COPIES } from './dispatch-plans.ts'
import { dispatchModel, startOf, type OfDriver, type World } from './dispatch-world.ts'

const model = dispatchModel(IN_COPIES)
let world: World = startOf(IN_COPIES)

export const doOfDriver = (act: OfDriver) => {
  world = model.ofDriver(world, act)
}
export const doOfWork = (act: 'is made late' | 'ends' | 'stops' | 'its changes are in') => {
  world = model.ofWork(world, act)
}
export const doOfOthers = (act: 'withdraw' | 'the wait takes it') => {
  world = model.ofOthers(world, act)
}

export const invWhatIsTakenBackStopsAndIsToldAsItIs = () => model.broken(world) === ''
