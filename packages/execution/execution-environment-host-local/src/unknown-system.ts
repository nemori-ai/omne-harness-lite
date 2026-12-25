import type { HeldSystem } from './content-swap/held-directory.ts'
import type { FilesBackend } from './files-backend.ts'
import { createHeldFiles, heldScope } from './held-files.ts'
import { heldLookup } from './held-lookup.ts'
import { createBasicFiles } from './host-file-basics.ts'
import { createOpenNamed } from './host-file-opening.ts'
import { tokenAt } from './host-paths.ts'
import { withoutContentChecks } from './windows-files/refusals.ts'

/** A system nothing here was written for holds no directory open. */
const noSystem: HeldSystem = {
  prerequisite: async () => 'unsatisfied',
  hold: async () => Promise.reject(new Error('no directory is held open on this system')),
  fold: (name: string) => name,
  swapWayAt: async () => undefined,
  takeTurns: async () => undefined,
}

/** Single files are read and written by path where no root is set; everything else is refused as unavailable. */
export const plainFiles: FilesBackend = {
  prerequisite: noSystem.prerequisite,
  objectToken: tokenAt,
  lookup: heldLookup(noSystem),
  engine(input) {
    const filesOf = createHeldFiles(noSystem, input)
    const { bind } = heldScope(noSystem, input)
    return owner => {
      const paths = bind(owner.close)
      const openNamed = createOpenNamed({ paths, close: owner.close, isShared: async () => true })
      return withoutContentChecks({
        ...filesOf(owner),
        ...createBasicFiles({ paths, openNamed, owner }),
      })
    }
  },
}
