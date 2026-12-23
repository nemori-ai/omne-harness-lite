import { workspaceCodec } from '@omne-harness/legal-identity'
import { selectedResource } from './workspace-selection.ts'
import type { SessionCreation, WorkSnapshot } from './values.ts'

/** What a creation says of where the session works. */
export type SessionPlace = Pick<SessionCreation, 'workspace' | 'workspaceAttachment' | 'drb'>

/** The place of a session that is to work where this one works now. */
export function placeOf(origin: Pick<WorkSnapshot, 'creation' | 'changes'>): SessionPlace {
  const selected = selectedResource(origin)
  if (selected?.kind === 'drb')
    return {
      workspace: null,
      workspaceAttachment: null,
      drb: { drb: selected.drb, basis: selected.basis },
    }
  if (selected?.kind === 'workspace')
    return { workspace: selected.workspace, workspaceAttachment: selected.attachment }
  return { workspace: null, workspaceAttachment: null }
}

/** Whether two places are the same one to work in, whatever evidence each stands on. */
export function samePlace(one: SessionPlace, other: SessionPlace): boolean {
  return (
    one.drb?.drb === other.drb?.drb &&
    one.workspace?.text === other.workspace?.text &&
    one.workspaceAttachment?.instance === other.workspaceAttachment?.instance
  )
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
