import type { HeldSystem } from '../content-swap/held-directory.ts'
import { fold, hold, swapWayAt } from './held-directory.ts'
import { takeTurns } from './name-turns.ts'
import { probeMacosFilesPrerequisite } from './prerequisite.ts'

export const macosHeldSystem: HeldSystem = Object.freeze({
  prerequisite: probeMacosFilesPrerequisite,
  hold,
  fold,
  swapWayAt,
  takeTurns,
})
