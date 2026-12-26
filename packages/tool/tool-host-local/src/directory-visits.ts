import { isAbsolute, normalize } from 'node:path'
import { workspaceCodec, type WorkspaceId } from '@omne-harness/legal-identity'
import type { ToolCallDirectory, ToolDirectoryVisit } from '@omne-harness/tool-contract'
import { ownerOf } from '@omne-harness/tool-contract/provider'
import { HOST_PATHS } from './host-paths.ts'

/** The author receives the facilities. Only their host can attest an operation's directory. Each one belongs to the attached workspace that holds it deepest. */
export function directoryObserver(pinned: ToolCallDirectory | undefined) {
  const visited = new Map<string, Readonly<{ id: WorkspaceId; paths: Set<string> }>>()
  const { roots = [], generation = '0' } = pinned ?? {}
  return {
    enabled: roots.some(({ workspace }) => workspace !== null),
    observed(path: string) {
      if (!isAbsolute(path) || normalize(path) !== path) return
      const owner = ownerOf(roots, path, HOST_PATHS)
      if (owner === null) return
      const { id, instance } = owner.workspace
      const held = visited.get(instance) ?? { id, paths: new Set() }
      held.paths.add(path)
      visited.set(instance, held)
    },
    receipt(): readonly ToolDirectoryVisit[] | undefined {
      const visits = [...visited].flatMap(([instance, { id, paths }]): ToolDirectoryVisit[] => {
        const workspace = workspaceCodec.encode(id)
        const directories = [...paths].sort()
        return workspace.ok
          ? [{ workspace: workspace.value, instance, generation, directories }]
          : []
      })
      return visits.length === 0 ? undefined : visits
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
export function directoryVisitsOf(environment: unknown): readonly ToolDirectoryVisit[] | undefined {
  return typeof environment === 'object' && environment !== null
    ? observers.get(environment)?.receipt()
    : undefined
}
