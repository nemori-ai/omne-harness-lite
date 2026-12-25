import type { FilesBackend } from '../files-backend.ts'
import { createHeldFiles } from '../held-files.ts'
import { heldLookup } from '../held-lookup.ts'
import { createBasicFiles } from '../host-file-basics.ts'
import { createOpenNamed } from '../host-file-opening.ts'
import { tokenAt } from '../host-paths.ts'
import { observedFiles } from '../observed-files.ts'
import { unrootedPaths } from '../scoped-paths.ts'
import { filesHelper } from './helper-program.ts'
import { tellingLacks } from './lacking.ts'
import { macosHeldSystem } from './system.ts'

export const macosFiles: FilesBackend = {
  prerequisite: macosHeldSystem.prerequisite,
  objectToken: tokenAt,
  lookup: heldLookup(macosHeldSystem),
  engine(input) {
    const filesOf = createHeldFiles(macosHeldSystem, input)
    return owner => {
      const { close } = owner
      const held = observedFiles(macosHeldSystem, filesOf(owner), input.scope, close)
      const files = tellingLacks(held, input)
      if (input.scope.write !== undefined) return files
      const paths = () => unrootedPaths
      const openNamed = createOpenNamed({ paths, close, isShared: async () => true })
      const plain = createBasicFiles({ paths, openNamed, owner })
      return {
        ...files,
        /** Without a helper no name can be changed, and nobody here changes one: a write that asks for nothing of
         *  what is there goes straight into its file. */
        async write(request) {
          const taken = {
            ...request,
            named: request.named && { ...request.named },
            binding: { ...request.binding },
            bytes: Uint8Array.from(request.bytes),
          }
          const isPlain = request.expected === undefined && request.executable === undefined
          return isPlain && (await filesHelper()).kind !== 'ready'
            ? plain.write(taken)
            : files.write(taken)
        },
      }
    }
  },
}
