import { markReadonly } from './directory.ts'
import { canonicalIntent } from './record.ts'
import type { Drb, DrbId, ResourceRef } from './values.ts'

/** What a consumer selected: nothing, one resource by itself, or a DRB. */
export type Selected =
  | Readonly<{ kind: 'none'; emptied: boolean }>
  | Readonly<{ kind: 'resource'; ref: ResourceRef; name: string }>
  | Readonly<{ kind: 'drb'; drb: DrbId }>
export const selectedDrb = (selected: Selected): DrbId | null =>
  selected.kind === 'drb' ? selected.drb : null

/** What a consumer is asked to select. `emptied`: all it had is taken away, so nothing is within its reach. `none`: it selects nothing still, and is not limited. */
export type Selecting =
  | Readonly<{ kind: 'emptied' }>
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'resource'; ref: ResourceRef }>
  | Readonly<{ kind: 'drb'; drb: DrbId }>

/** The version of what is attached that the asker looked at: the selection, and the revision of a DRB. */
export type Seen =
  | Readonly<{ kind: 'none'; emptied: boolean }>
  | Readonly<{ kind: 'resource'; ref: ResourceRef }>
  | Readonly<{ kind: 'drb'; drb: DrbId; revision: number }>

export type AttachOperation =
  /** `what` carries its mark for reading only; a DRB is attached whole. */
  | Readonly<{ kind: 'attach' | 'replace'; what: ResourceRef }>
  | Readonly<{ kind: 'detach' | 'make-main'; what: ResourceRef }>
  | Readonly<{ kind: 'set-readonly'; what: ResourceRef; readonly: boolean }>

/** One resource whatever its mark: two members with the same one point to the same thing. */
export const placeOf = (ref: ResourceRef): string => canonicalIntent(markReadonly(ref, false))

export function seenIs(seen: Seen, selected: Selected, drb: Drb | undefined): boolean {
  switch (selected.kind) {
    case 'none':
      return seen.kind === 'none' && seen.emptied === selected.emptied
    case 'resource':
      return seen.kind === 'resource' && placeOf(seen.ref) === placeOf(selected.ref)
    case 'drb':
      return (
        seen.kind === 'drb' &&
        seen.drb === selected.drb &&
        seen.revision === (drb?.definition.revision ?? 0)
      )
  }
}
