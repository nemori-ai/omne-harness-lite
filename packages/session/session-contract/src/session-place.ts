import { workspaceCodec } from '@omne-harness/legal-identity'
import { selectedResource, writtenAttached } from './workspace-selection.ts'
import type {
  AttachedWorkspace,
  DeclarationChange,
  SessionCreation,
  WorkSnapshot,
} from './values.ts'

export type SessionPlace = Pick<
  SessionCreation,
  'workspace' | 'workspaceAttachment' | 'drb' | 'emptied' | 'attached' | 'carried' | 'sealed'
>

const NOWHERE = Object.freeze({ workspace: null, workspaceAttachment: null })

export function placeOf(origin: Pick<WorkSnapshot, 'creation' | 'changes'>): SessionPlace {
  const place = selectedPlace(origin)
  return origin.creation.sealed === true ? { ...place, sealed: true } : place
}

function selectedPlace(origin: Pick<WorkSnapshot, 'creation' | 'changes'>): SessionPlace {
  const selected = selectedResource(origin)
  const now = writtenAttached(origin)
  const attached = now === null ? {} : { attached: now }
  switch (selected.kind) {
    case 'drb':
      return { ...NOWHERE, drb: { drb: selected.drb, basis: selected.basis }, ...attached }
    case 'workspace':
      return {
        workspace: selected.workspace,
        workspaceAttachment: selected.attachment,
        ...attached,
      }
    case 'none':
      return selected.why === 'emptied' ? { ...NOWHERE, emptied: true } : NOWHERE
  }
}

export function samePlace(one: SessionPlace, other: SessionPlace): boolean {
  return (
    one.drb?.drb === other.drb?.drb &&
    one.emptied === other.emptied &&
    one.sealed === other.sealed &&
    one.workspace?.text === other.workspace?.text &&
    one.workspaceAttachment?.instance === other.workspaceAttachment?.instance
  )
}

// The name of a workspace that could not be read is a stand-in, so it tells no two of them apart.
const sameWorkspace = (one: AttachedWorkspace, other: AttachedWorkspace) =>
  one.workspace === other.workspace &&
  one.instance === other.instance &&
  one.subdirectory === other.subdirectory &&
  one.writable === other.writable &&
  (one.name === other.name || one.unread === true || other.unread === true)

const sameAttached = (one: readonly AttachedWorkspace[], other: readonly AttachedWorkspace[]) =>
  one.length === other.length && one.every((each, index) => sameWorkspace(each, other[index]!))

/** Whether a change leaves a session where it stands: one that lets go of something does not. A DRB can stay selected while the workspaces in it change; what was not written down is written by the same choice made again. */
export function standsAlready(
  snapshot: Pick<WorkSnapshot, 'creation' | 'changes'>,
  change: Extract<DeclarationChange, { kind: 'workspace' }>,
): boolean {
  if ((change.frees ?? []).length > 0) return false
  const next = placeOf({ creation: snapshot.creation, changes: [change] })
  if (!samePlace(placeOf(snapshot), next)) return false
  const attached = writtenAttached(snapshot)
  if (attached === null) return false
  return next.drb === undefined || sameAttached(attached, change.attached)
}

/** A place as text, for an owner that only keeps it and hands it back. */
export function placeText(place: SessionPlace): string {
  if (place.workspace === null) return JSON.stringify(place)
  const workspace = workspaceCodec.encode(place.workspace)
  if (!workspace.ok)
    throw new TypeError('the workspace of a place was not minted by legal-identity')
  return JSON.stringify({ ...place, workspace: workspace.value })
}

/** Null: not a text `placeText` gave. What the place says is judged when a session is created with it. */
export function parsePlace(text: string): SessionPlace | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null || !('workspace' in value)) return null
  if (value.workspace === null) return value as SessionPlace
  const workspace = workspaceCodec.parse(String(value.workspace))
  return workspace.ok ? ({ ...value, workspace: workspace.value } as SessionPlace) : null
}
