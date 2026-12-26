import type { WorkspaceId } from '@omne-harness/legal-identity'
import type {
  AttachedWorkspace,
  DeclarationChange,
  SelectedDrb,
  SessionCreation,
  WorkSnapshot,
  WorkspaceAttachment,
} from './values.ts'

export type WorkspaceSelection = Readonly<{
  workspace: WorkspaceId
  attachment: WorkspaceAttachment
}>

type WorkspaceChange = Extract<DeclarationChange, { kind: 'workspace' }>

export type SelectedResource =
  | (WorkspaceSelection & Readonly<{ kind: 'workspace' }>)
  | (SelectedDrb & Readonly<{ kind: 'drb' }>)

/** `never`: it selected none so far. `opted-out`: a person chose to work without a workspace. `emptied`: all that was attached was taken away. Only the last one leaves files out of reach. */
export type NothingSelected = Readonly<{
  kind: 'none'
  why: 'never' | 'opted-out' | 'emptied'
}>

export type SeenSelection =
  | Readonly<{ kind: 'none'; emptied: boolean }>
  | Readonly<{ kind: 'workspace'; workspace: string; instance: string }>
  | Readonly<{ kind: 'drb'; drb: string }>

type Standing = Pick<WorkSnapshot, 'creation' | 'changes'>

const lastChange = (snapshot: Standing): WorkspaceChange | undefined =>
  snapshot.changes?.findLast((change): change is WorkspaceChange => change.kind === 'workspace')

/** The resource a session stands at: its last change, or what it was created with. */
export function selectedResource(snapshot: Standing): SelectedResource | NothingSelected {
  const changed = lastChange(snapshot)
  const { creation } = snapshot
  // A workspace is committed with its attachment or not at all, and never with a DRB: the commands are judged so.
  const [workspace, attachment, stands] =
    changed === undefined
      ? [creation.workspace, creation.workspaceAttachment, creation]
      : [changed.value, changed.workspaceAttachment, changed]
  if (stands.drb !== undefined) return { kind: 'drb', ...stands.drb }
  if (workspace !== null)
    return { kind: 'workspace', workspace, attachment: attachment as WorkspaceAttachment }
  if (stands.emptied === true) return { kind: 'none', why: 'emptied' }
  return { kind: 'none', why: changed === undefined ? 'never' : 'opted-out' }
}

export function selectionIs(snapshot: Standing, seen: SeenSelection): boolean {
  const now = selectedResource(snapshot)
  switch (now.kind) {
    case 'none':
      return seen.kind === 'none' && seen.emptied === (now.why === 'emptied')
    case 'drb':
      return seen.kind === 'drb' && seen.drb === now.drb
    case 'workspace':
      return (
        seen.kind === 'workspace' &&
        seen.workspace === now.workspace.text &&
        seen.instance === now.attachment.instance
      )
  }
}

/** Null: they were not written down when the session selected what it stands at, so which they are is not known. */
export function writtenAttached(snapshot: Standing): readonly AttachedWorkspace[] | null {
  const { attached } = lastChange(snapshot) ?? snapshot.creation
  return attached ?? (selectedResource(snapshot).kind === 'none' ? [] : null)
}

/** The workspaces attached to a session, the main one first; one selected without its name written down goes by its identity. Null: which they are is not known. */
export function attachedWorkspaces(snapshot: Standing): readonly AttachedWorkspace[] | null {
  const attached = writtenAttached(snapshot)
  const selected = selectedResource(snapshot)
  if (attached !== null || selected.kind !== 'workspace') return attached
  const { workspace, attachment } = selected
  const { text } = workspace
  return [
    { workspace: text, instance: attachment.instance, name: text, writable: true, unread: true },
  ]
}

export type ListedWorkspace = Readonly<{ workspace: string; name: string | null }>

export function listedWorkspaces(snapshot: Standing): readonly ListedWorkspace[] | null {
  const attached = writtenAttached(snapshot)
  if (attached === null)
    return attachedWorkspaces(snapshot)?.map(({ workspace }) => ({ workspace, name: null })) ?? null
  return attached
    .filter((each, at) => attached.findIndex(one => one.workspace === each.workspace) === at)
    .map(({ workspace, name }) => ({ workspace, name }))
}

export function workspaceSelection(snapshot: Standing): WorkspaceSelection | null {
  const selected = selectedResource(snapshot)
  if (selected.kind !== 'workspace') return null
  return { workspace: selected.workspace, attachment: selected.attachment }
}

type Instance = Readonly<{ workspace: string; instance: string }>

function isAttachedIn(stood: SessionCreation | WorkspaceChange, at: Instance): boolean {
  const same = (each: Instance) => each.workspace === at.workspace && each.instance === at.instance
  if (stood.drb !== undefined) return stood.attached?.some(same) ?? true
  const workspace = 'definition' in stood ? stood.workspace : stood.value
  const instance = stood.workspaceAttachment?.instance
  return (
    workspace != null && instance !== undefined && same({ workspace: workspace.text, instance })
  )
}

/** Whether an instance that was attached after so many selections has been so ever since. What a DRB has attached is written down only after it changed, so the last word on that is not the log's. */
export function hasBeenAttached(
  { creation, changes = [] }: Standing,
  { generation, ...at }: Instance & Readonly<{ generation: string }>,
): boolean {
  const selections = changes.filter((each): each is WorkspaceChange => each.kind === 'workspace')
  const last = selections.at(-1) ?? creation
  return (
    Number(generation) <= selections.length &&
    (last.drb !== undefined || isAttachedIn(last, at)) &&
    selections.slice(Number(generation)).every(each => isAttachedIn(each, at))
  )
}
