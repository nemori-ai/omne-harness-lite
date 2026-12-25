import {
  segmentsBelow,
  type FilesScope,
  type PathStyle,
} from '@omne-harness/execution-environment-contract'
import type { WorkspaceId } from '@omne-harness/legal-identity'
import type { ToolCallDirectory, ToolCallRoot } from './definitions.ts'

/** The files a call pinned to a directory may read and write: its pinned scope, or both sides below its path. */
export function pinnedFiles(directory: ToolCallDirectory): FilesScope {
  if (directory.path === null) return directory.files
  return directory.files ?? { read: directory.path, write: directory.path }
}

export type PinnedInstance = Readonly<{ id: WorkspaceId; instance: string }>
export type PinnedRoots =
  | Readonly<{ kind: 'read'; roots: readonly ToolCallRoot[]; instances: readonly PinnedInstance[] }>
  | Readonly<{ kind: 'not-read'; instances: readonly PinnedInstance[] }>

const isPinnedInstance = (value: unknown): value is PinnedInstance =>
  typeof value === 'object' && value !== null && 'id' in value && 'instance' in value

/** What a call was pinned to. A stored request of another form is not read: it is known only which instance it names. */
export function pinnedRoots(directory: ToolCallDirectory | undefined): PinnedRoots {
  if (directory === undefined) return { kind: 'read', roots: [], instances: [] }
  const { roots, workspace } = directory as Partial<ToolCallDirectory> & { workspace?: unknown }
  if (!Array.isArray(roots))
    return { kind: 'not-read', instances: isPinnedInstance(workspace) ? [workspace] : [] }
  const all = directory.roots.flatMap(root => (root.workspace === null ? [] : [root.workspace]))
  const instances = new Map(all.map(each => [each.instance, each]))
  return { kind: 'read', roots: directory.roots, instances: [...instances.values()] }
}

/** The root whose directory the call works in by default. */
export function mainRootOf(directory: ToolCallDirectory): ToolCallRoot | undefined {
  const pinned = pinnedRoots(directory)
  return pinned.kind === 'read'
    ? pinned.roots.find(({ path }) => path === directory.path)
    : undefined
}

export type OwnedPath = Readonly<{
  workspace: NonNullable<ToolCallRoot['workspace']>
  below: readonly string[]
}>

/** Whose a path is: of the instance whose own root is the deepest over it, whatever part of it is attached. */
export function ownerOf(
  roots: readonly ToolCallRoot[],
  path: string,
  style: PathStyle,
): OwnedPath | null {
  let owner: OwnedPath | null = null
  for (const { workspace } of roots) {
    const below = workspace === null ? undefined : segmentsBelow(workspace.root, path, style)
    if (workspace === null || below === undefined) continue
    if (owner === null || below.length < owner.below.length) owner = { workspace, below }
  }
  return owner
}
