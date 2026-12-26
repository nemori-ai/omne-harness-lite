import type { FilesBackend } from '../files-backend.ts'
import { reject } from '../host-paths.ts'
import { windowsSegmentsBelow } from '../root-segments.ts'
import { closeRefusalBy, pickFences, scopeFences } from '../scope-fences.ts'
import { createWindowsBatch } from './batch.ts'
import {
  createWindowsFiles,
  createWindowsRootIdentity,
  probeWindowsFilesPrerequisite,
  windowsObjectInfo,
} from './facility.ts'
import { windowsLookup } from './lookup.ts'
import { onVersionsOnly, withoutContentChecks } from './refusals.ts'

export const windowsFiles: FilesBackend = {
  prerequisite: probeWindowsFilesPrerequisite,
  async objectToken(path) {
    const found = await windowsObjectInfo(path)
    if (!found.ok) throw new Error(`no host object token for the path: ${found.failure}`)
    return { token: found.value.token }
  },
  lookup: windowsLookup,
  engine({ scope, objectOf, expectedRoot, stateDirectory, limits, generation, running, diagnose }) {
    const fences = scopeFences(
      scope,
      root => ({ root, identity: createWindowsRootIdentity(root, expectedRoot(root)) }),
      'windows',
    )
    const roots = pickFences(fences, found => found)
    return ({ issue, sealed }) => {
      const files = createWindowsFiles({ roots, limits, scope, objectOf, issue })
      const batch = createWindowsBatch({
        files,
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
          const found = fences[effect]?.at(path)
          return found === undefined || (await windowsSegmentsBelow(found.root, path)) === undefined
            ? reject(requestId, 'notAuthorized')
            : undefined
        }),
      }
    }
  },
}
