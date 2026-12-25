import { isAbsolute, normalize } from 'node:path'
import { workspaceCodec } from '@omne-harness/legal-identity'
import {
  mainRootOf,
  type ToolCallDirectory,
  type ToolDirectoryVisit,
} from '@omne-harness/tool-contract'
import { ownerOf } from '@omne-harness/tool-contract/provider'
import { HOST_PATHS } from './host-paths.ts'

/** The author receives the facilities. Only their host can attest an operation's directory. */
export function directoryObserver(pinned: ToolCallDirectory | undefined) {
  const visited = new Set<string>()
  const main = pinned === undefined ? null : (mainRootOf(pinned)?.workspace ?? null)
  const generation = pinned?.path == null ? undefined : pinned.generation
  return {
    enabled: main !== null,
    observed(path: string) {
      if (pinned === undefined || !isAbsolute(path) || normalize(path) !== path) return
      const owner = ownerOf(pinned.roots, path, HOST_PATHS)
      if (owner !== null && owner.workspace.instance === main?.instance) visited.add(path)
    },
    receipt(): ToolDirectoryVisit | undefined {
      if (main === null || visited.size === 0) return undefined
      const workspace = workspaceCodec.encode(main.id)
      if (!workspace.ok) return undefined
      return {
        workspace: workspace.value,
        instance: main.instance,
        generation: generation ?? '0',
        directories: [...visited].sort(),
      }
    },
  }
}

const observers = new WeakMap<object, ReturnType<typeof directoryObserver>>()
export function rememberDirectoryObserver(
  environment: object,
  observer: ReturnType<typeof directoryObserver>,
) {
  observers.set(environment, observer)
}
export function directoryVisitOf(environment: unknown): ToolDirectoryVisit | undefined {
  return typeof environment === 'object' && environment !== null
    ? observers.get(environment)?.receipt()
    : undefined
}
