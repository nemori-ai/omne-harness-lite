import type { FilesBackend } from '../files-backend.ts'
import { createBasicFiles } from '../host-file-basics.ts'
import { createOpenNamed } from '../host-file-opening.ts'
import { failed, tokenAt } from '../host-paths.ts'
import { closeRefusalBy, pickFences, scopeFences } from '../scope-fences.ts'
import { unrootedPaths } from '../scoped-paths.ts'
import { onVersionsOnly, withoutContentChecks } from '../windows-files/refusals.ts'
import { createMacosBatch } from './batch.ts'
import { createMacosFiles } from './facility.ts'
import { macosLookup } from './lookup.ts'
import { createMacosPaths, createMacosRootIdentity } from './paths.ts'
import { macosFilesPrerequisite, probeMacosFilesPrerequisite } from './prerequisite.ts'
import { lacking } from './unavailable.ts'

export const macosFiles: FilesBackend = {
  prerequisite: probeMacosFilesPrerequisite,
  objectToken: tokenAt,
  lookup: macosLookup,
  engine({ scope, expectedRoot, stateDirectory, limits, generation, running, diagnose }) {
    const fences = scopeFences(
      scope,
      root => createMacosRootIdentity(root, expectedRoot(root)),
      'posix',
    )
    const roots = pickFences(fences, identity => identity)
    const prerequisite = macosFilesPrerequisite(stateDirectory)
    return owner => {
      const { close, issue, sealed } = owner
      const paths = () => unrootedPaths
      const openNamed = createOpenNamed({ paths, close, isShared: async () => true })
      const files = createMacosFiles({
        rootIdentity: roots,
        unbounded: createBasicFiles({ paths, openNamed, owner }),
        limits,
        scope,
        prerequisite,
        issue,
        diagnose,
      })
      const batch = createMacosBatch({
        files,
        prerequisite,
        ...(roots.write && { rootIdentity: roots.write }),
        ...(stateDirectory !== undefined && { stateDirectory }),
        generation,
        running,
        sealed,
        diagnose,
      })
      return {
        ...withoutContentChecks(files),
        commitBatch: onVersionsOnly(batch.commitBatch),
        recoverBatch: batch.recoverBatch,
        closeRefusal: closeRefusalBy(fences, async (requestId, path, effect) => {
          const located = await createMacosPaths(roots[effect])(path)
          if (!located.ok && located.failure === 'unavailable')
            return lacking(diagnose, 'root', 'close', requestId)
          if (!located.ok) return failed(requestId, located.failure)
          return (await prerequisite())
            ? undefined
            : lacking(diagnose, 'prerequisite', 'close', requestId)
        }),
      }
    }
  },
}
