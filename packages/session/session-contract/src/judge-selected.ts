import { workspaceCodec, type WorkspaceId } from '@omne-harness/legal-identity'
import { invalid } from './decision-support.ts'
import type { Decision } from './judgments.ts'
import type { SelectedDrb, WorkspaceAttachment } from './values.ts'

function mintedWorkspace(workspace: WorkspaceId): boolean {
  return workspaceCodec.encode(workspace).ok
}

function textRefusal(value: unknown): string | null {
  if (typeof value !== 'string') return 'type'
  return value.length === 0 ? 'empty' : null
}

function judgeWorkspace(
  workspace: WorkspaceId | null,
  attachment: WorkspaceAttachment | null | undefined,
  path: Readonly<{ workspace: string; attachment: string }>,
): Decision | null {
  if (attachment === undefined) return invalid(path.attachment, 'the field is missing')
  if (workspace === null)
    return attachment === null
      ? null
      : invalid(path.attachment, 'an attachment without a workspace')
  if (!mintedWorkspace(workspace)) return invalid(path.workspace, 'not a legal WorkspaceId')
  if (attachment === null || typeof attachment !== 'object')
    return invalid(path.attachment, 'a workspace without an attachment object')
  for (const field of ['instance', 'basis'] as const) {
    const reason = textRefusal(attachment[field])
    if (reason !== null) return invalid(`${path.attachment}.${field}`, reason)
  }
  return null
}

function judgeDrb(
  selected: Readonly<{ workspace: WorkspaceId | null; drb?: SelectedDrb | undefined }>,
  path: string,
): Decision | null {
  const { drb } = selected
  if (drb === undefined) return null
  if (selected.workspace !== null) return invalid(path, 'a DRB selected with a workspace')
  if (drb === null || typeof drb !== 'object') return invalid(path, 'not a selected DRB')
  for (const field of ['drb', 'basis'] as const) {
    const reason = textRefusal(drb[field])
    if (reason !== null) return invalid(`${path}.${field}`, reason)
  }
  return null
}

type Paths = Readonly<{ workspace: string; attachment: string; drb: string }>

/** A workspace with its attachment, a DRB with its basis, or neither: never the two together. */
export function judgeSelected(
  selected: Readonly<{ workspace: WorkspaceId | null; drb?: SelectedDrb | undefined }>,
  attachment: WorkspaceAttachment | null | undefined,
  path: Paths,
): Decision | null {
  return judgeWorkspace(selected.workspace, attachment, path) ?? judgeDrb(selected, path.drb)
}
