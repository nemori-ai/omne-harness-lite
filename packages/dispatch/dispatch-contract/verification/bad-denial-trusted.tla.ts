import { BROKEN } from './dispatch-plans.ts'
import { dispatchModel, startOf, type OfDriver, type World } from './dispatch-world.ts'

const model = dispatchModel(BROKEN.denialTrusted)
let world: World = startOf(BROKEN.denialTrusted)

export const doOfDriver = (act: OfDriver) => {
  world = model.ofDriver(world, act)
}
export const doOfWork = (act: 'is made late') => {
  world = model.ofWork(world, act)
}
export const doOfOthers = (act: 'take the grant away') => {
  world = model.ofOthers(world, act)
}

export const invWhatIsTakenBackStopsAndIsToldAsItIs = () => model.broken(world) === ''
