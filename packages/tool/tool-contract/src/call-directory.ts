import {
  segmentsBelow,
  type FilesScope,
  type PathStyle,
} from '@omne-harness/execution-environment-contract'
import type { ToolCallDirectory, ToolCallRoot } from './definitions.ts'

/** The files a call pinned to a directory may read and write: its pinned scope, or both sides below its path. */
export function pinnedFiles(directory: ToolCallDirectory): FilesScope {
  return directory.files ?? { read: directory.path, write: directory.path }
}

/** The root whose directory the call works in by default. */
export const mainRootOf = (directory: ToolCallDirectory): ToolCallRoot | undefined =>
  directory.roots.find(({ path }) => path === directory.path)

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
