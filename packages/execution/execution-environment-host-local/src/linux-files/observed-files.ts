import { basename, dirname, join } from 'node:path'
import type {
  FacilityResult,
  FileRequest,
  FilesScope,
  FileSystemFacility,
} from '@omne-harness/execution-environment-contract'
import { isHostPath, pathWithoutTrailingSlash, type CloseHandle } from '../host-paths.ts'
import { openFileDirectory } from '../open-file-directory.ts'
import { hold, pathOf } from './held-directory.ts'

export function observeLinuxBasicFiles(
  files: FileSystemFacility<unknown>,
  scope: FilesScope,
  close: CloseHandle,
) {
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
        const path = `${pathOf({ parent, name: '.' })}/${name}${request.path.endsWith('/') ? '/' : ''}`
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
  if (scope.read === undefined) {
    files.read = pinned(files.read)
    files.stat = pinned(files.stat)
  }
  if (scope.write === undefined) files.write = pinned(files.write)
}
