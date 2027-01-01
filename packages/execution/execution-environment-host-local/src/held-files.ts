import { constants } from 'node:fs'
import { join } from 'node:path'
import { createFileChanges, type FileChanges } from './content-swap/file-changes.ts'
import type { HeldSystem } from './content-swap/held-directory.ts'
import { createKeptFiles } from './content-swap/kept-files.ts'
import { createNameGuard } from './content-swap/name-guard.ts'
import { createSideClearing } from './content-swap/side-clearing.ts'
import type { FilesInput, FilesOwner, OwnedFiles } from './files-backend.ts'
import { createHeldPaths } from './held-paths.ts'
import { createBasicFiles } from './host-file-basics.ts'
import { createHostFileBatch } from './host-file-batch.ts'
import { askOf, createOpenNamed } from './host-file-opening.ts'
import { createHostFileTree } from './host-file-tree.ts'
import { gate, tokenOf, versionOf, type CloseHandle } from './host-paths.ts'
import { closeRefusalBy, scopeFences } from './scope-fences.ts'
import { bindScoped } from './scoped-paths.ts'

/** The paths of a scope as a system holds its directories; a root is opened when something below it is first asked for. */
export function heldScope(system: HeldSystem, input: FilesInput) {
  const { scope, expectedRoot, stateDirectory: probeDirectory } = input
  const fences = scopeFences(
    scope,
    root => createHeldPaths(system, { root, expectedRoot: expectedRoot(root), probeDirectory }),
    'posix',
  )
  const unrooted = createHeldPaths(system, { probeDirectory })
  return { fences, bind: (close: CloseHandle) => bindScoped(fences, unrooted, close) }
}

/** The files of a system that holds directories open: every change goes the steps of `content-swap`. */
export function createHeldFiles(system: HeldSystem, input: FilesInput) {
  const { scope, objectOf, limits, stateDirectory, generation, running, diagnose, onStep, textOf } =
    input
  const { fences, bind } = heldScope(system, input)
  return (owner: FilesOwner): OwnedFiles => {
    const { close, drain, sealed, share } = owner
    const kept =
      stateDirectory === undefined || share === undefined
        ? undefined
        : createKeptFiles(join(stateDirectory, 'overwritten', share), limits, input.now)
    const paths = bind(close)
    const clearing = createSideClearing({ kept, close, diagnose })
    const guard = createNameGuard({
      system,
      clearing,
      waitMs: limits.writeWaitMs,
      leave: owner.leave,
    })
    const openNamed = createOpenNamed({
      paths,
      close,
      isShared: (path, file) => changes.isShared(path, file),
    })
    const changes: FileChanges = createFileChanges({
      system,
      paths,
      scope,
      guard,
      clearing,
      onStep,
      kept,
      close,
      openTarget: request => openNamed(askOf(request), constants.O_RDWR, 'replace'),
      identityOf: stat => {
        const object = tokenOf(stat)
        return { object, handle: owner.issue(object), version: versionOf(stat) }
      },
    })
    const { issue } = owner
    const tree = {
      paths,
      scope,
      pathStyle: 'posix' as const,
      objectOf,
      limits,
      guard,
      changes,
      close,
      issue,
      drain,
      ...(textOf && { textOf }),
    }
    const batch = { paths, guard, changes, stateDirectory, generation, running }
    return {
      ...createBasicFiles({ paths, openNamed, owner, changes }),
      ...createHostFileTree(tree),
      ...createHostFileBatch({ ...batch, sealed, close, drain, diagnose }),
      listKept: changes.listKept,
      readKept: changes.readKept,
      closeRefusal: closeRefusalBy(fences, (requestId, path, effect) =>
        gate(paths, requestId, [{ path, effect }]),
      ),
    }
  }
}
