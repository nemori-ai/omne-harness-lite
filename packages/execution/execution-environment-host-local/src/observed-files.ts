import { basename, dirname, join } from 'node:path'
import type {
  FacilityResult,
  FileRequest,
  FilesScope,
} from '@omne-harness/execution-environment-contract'
import type { HeldSystem } from './content-swap/held-directory.ts'
import type { BasicFiles } from './host-file-basics.ts'
import { isHostPath, pathWithoutTrailingSlash, type CloseHandle } from './host-paths.ts'
import { openFileDirectory } from './open-file-directory.ts'

/** Without a root a path may be led elsewhere, so an observed request goes by the directory it opened first. */
export function observedFiles<F extends BasicFiles>(
  { hold }: Pick<HeldSystem, 'hold'>,
  files: F,
  scope: FilesScope,
  close: CloseHandle,
): F {
  function pinned<Q extends FileRequest<unknown>, T extends object>(
    perform: (request: Q) => Promise<FacilityResult<T>>,
  ) {
    return async (request: Q): Promise<FacilityResult<T>> => {
      if (
        !request.observeDirectory ||
        request.binding.kind !== 'host_machine' ||
        !isHostPath(request.path)
      )
        return perform(request)
      request = {
        ...request,
        named: request.named && { ...request.named },
        binding: { ...request.binding },
        ...('bytes' in request && request.bytes instanceof Uint8Array
          ? { bytes: Uint8Array.from(request.bytes) }
          : {}),
      }
      const original = pathWithoutTrailingSlash(request.path)
      let parent: Awaited<ReturnType<typeof hold>>
      try {
        parent = await hold(dirname(original), { followLast: true })
      } catch {
        return perform(request)
      }
      try {
        const directory = (await openFileDirectory(parent, true)).verifiedDirectories?.[0]
        if (!directory) return await perform(request)
        const name = basename(original) || '.'
        // Keeping the final "." makes lstat of the parent name the held directory, including on create.
        const path = `${parent.here}/./${name}${request.path.endsWith('/') ? '/' : ''}`
        const answer = await perform({ ...request, path })
        if (answer.kind !== 'done') return answer
        const entered =
          'type' in answer.value && answer.value.type === 'directory'
            ? join(directory, name)
            : directory
        return { ...answer, verifiedDirectories: [entered] }
      } finally {
        await close(parent)
      }
    }
  }
  return {
    ...files,
    ...(scope.read === undefined && { read: pinned(files.read), stat: pinned(files.stat) }),
    ...(scope.write === undefined && { write: pinned(files.write) }),
  }
}
