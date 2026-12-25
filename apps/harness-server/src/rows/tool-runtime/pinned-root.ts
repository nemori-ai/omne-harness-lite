import { workspaceCodec } from '@omne-harness/legal-identity'
import type { ToolCallRoot } from '@omne-harness/tool-contract'

/** The root as its request pinned it. The request may be a copy, so the identity of its workspace is read again from its text; null when that is none. */
export function pinnedRoot(root: ToolCallRoot): ToolCallRoot | null {
  const { path, workspace } = root
  if (workspace === null) return root
  const parsed = workspaceCodec.parse(String((workspace.id as { text?: unknown }).text))
  return parsed.ok ? { path, workspace: { ...workspace, id: parsed.value } } : null
}
