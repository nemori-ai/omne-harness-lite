import type { FilesBackend } from '../files-backend.ts'
import { createHeldFiles } from '../held-files.ts'
import { heldLookup } from '../held-lookup.ts'
import { tokenAt } from '../host-paths.ts'
import { observedFiles } from '../observed-files.ts'
import { linuxHeldSystem } from './system.ts'

export const linuxFiles: FilesBackend = {
  prerequisite: linuxHeldSystem.prerequisite,
  objectToken: tokenAt,
  lookup: heldLookup(linuxHeldSystem),
  engine(input) {
    const filesOf = createHeldFiles(linuxHeldSystem, input)
    return owner => observedFiles(linuxHeldSystem, filesOf(owner), input.scope, owner.close)
  },
}
