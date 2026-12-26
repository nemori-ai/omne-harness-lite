import type { HeldSystem } from '../content-swap/held-directory.ts'
import { hold, swapWayAt } from './held-directory.ts'
import { takeTurns } from './name-turns.ts'
import { probeLinuxFilesPrerequisite } from './prerequisite.ts'

export const linuxHeldSystem: HeldSystem = Object.freeze({
  prerequisite: probeLinuxFilesPrerequisite,
  hold,
  fold: (name: string) => name,
  swapWayAt,
  takeTurns,
})
