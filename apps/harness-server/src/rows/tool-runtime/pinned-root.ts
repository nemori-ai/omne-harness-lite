import { workspaceCodec, type WorkspaceId } from '@omne-harness/legal-identity'
import type { ToolCallRoot } from '@omne-harness/tool-contract'

/** The workspace a request pins. The request may be a copy, so its identity is read again from its text; null when that is none. */
export function pinnedWorkspace(id: WorkspaceId): WorkspaceId | null {
  const parsed = workspaceCodec.parse(String((id as { text?: unknown }).text))
  return parsed.ok ? parsed.value : null
}

export function pinnedRoot(root: ToolCallRoot): ToolCallRoot | null {
  if (root.workspace === null) return root
  const id = pinnedWorkspace(root.workspace.id)
  return id === null ? null : { ...root, workspace: { ...root.workspace, id } }
}
