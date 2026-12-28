import { tmpdir } from 'node:os'
import type { HeldSystem } from '../content-swap/held-directory.ts'
import { fold, hold, swapWayAt } from './held-directory.ts'
import { takeTurns } from './name-turns.ts'
import { probeMacosFilesPrerequisite } from './prerequisite.ts'

const satisfied = new Set<string>()

/** The probe starts a process, and whoever reads one file makes an engine for it: what was satisfied is not asked again. */
async function prerequisite(directory: string = tmpdir()) {
  if (satisfied.has(directory)) return 'satisfied'
  const found = await probeMacosFilesPrerequisite(directory)
  if (found === 'satisfied') satisfied.add(directory)
  return found
}

export const macosHeldSystem: HeldSystem = Object.freeze({
  prerequisite,
  hold,
  fold,
  swapWayAt,
  takeTurns,
})
