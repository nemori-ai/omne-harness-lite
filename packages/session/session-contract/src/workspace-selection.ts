import type { WorkspaceId } from '@omne-harness/legal-identity'
import type { DeclarationChange, SelectedDrb, WorkSnapshot, WorkspaceAttachment } from './values.ts'

export type WorkspaceSelection = Readonly<{
  workspace: WorkspaceId
  attachment: WorkspaceAttachment
}>

type WorkspaceChange = Extract<DeclarationChange, { kind: 'workspace' }>

/** What a session selects to work in: one workspace or one DRB, never both. */
export type SelectedResource =
  | (WorkspaceSelection & Readonly<{ kind: 'workspace' }>)
  | (SelectedDrb & Readonly<{ kind: 'drb' }>)

/** The resource a session stands at: its last change, or what it was created with. Null: none. */
export function selectedResource(
  snapshot: Pick<WorkSnapshot, 'creation' | 'changes'>,
): SelectedResource | null {
  const changed = snapshot.changes?.findLast(
    (change): change is WorkspaceChange => change.kind === 'workspace',
  )
  const { creation } = snapshot
  // A workspace is committed with its attachment or not at all, and never with a DRB: the commands are judged so.
  const [workspace, attachment, drb] =
    changed === undefined
      ? [creation.workspace, creation.workspaceAttachment, creation.drb]
      : [changed.value, changed.workspaceAttachment, changed.drb]
  if (drb !== undefined) return { kind: 'drb', ...drb }
  return workspace === null
    ? null
    : { kind: 'workspace', workspace, attachment: attachment as WorkspaceAttachment }
}

export function workspaceSelection(
  snapshot: Pick<WorkSnapshot, 'creation' | 'changes'>,
): WorkspaceSelection | null {
  const selected = selectedResource(snapshot)
  if (selected?.kind !== 'workspace') return null
  return { workspace: selected.workspace, attachment: selected.attachment }
}

/** Returning to the same instance starts a new binding after an intervening selection. */
export function workspaceGeneration(snapshot: Pick<WorkSnapshot, 'creation' | 'changes'>): string {
  let previous = snapshot.creation.workspaceAttachment?.instance ?? null
  let previousWorkspace = snapshot.creation.workspace
  let generation = 0
  for (const change of snapshot.changes ?? []) {
    if (change.kind !== 'workspace') continue
    const next = change.workspaceAttachment?.instance ?? null
    if (next !== previous || change.value?.text !== previousWorkspace?.text) generation++
    previous = next
    previousWorkspace = change.value
  }
  return String(generation)
}
