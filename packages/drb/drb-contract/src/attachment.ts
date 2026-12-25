import type { AttachOperation, Seen, Selecting } from './attached.ts'
import type { Way } from './attaching.ts'
import type { Asker, DirectoryRoot } from './resource.ts'
import type { Outcome } from './services.ts'
import type { Actor, DrbId, MemberPath, ResourceRef, Role } from './values.ts'

/** What a member gives the selection now. One that gives directories and gives none says which it is: a condition is missing, it is not available, or it could not be told. */
export type Given =
  | Readonly<{ state: 'given'; roots: readonly DirectoryRoot[] }>
  | Readonly<{ state: 'nothing' }>
  | Readonly<{ state: 'missing' | 'unavailable' | 'unread'; reason: string }>
/** A member of a selection where the walk reaches it, or a resource selected by itself: that one is within no DRB. The first with `directory` is the main one, whatever it gives now. */
export type SelectedMember = Readonly<{
  from: MemberPath
  within: DrbId | null
  ref: ResourceRef
  role: Role
  directory?: true
  bars?: true
  gave: Given
}>
export type Lacking = Readonly<{ from: MemberPath; name: string; reason: string }>
/** One place attached to a consumer, in their order: the first is the main one. `brought`: the DRB it is written in when that is not the selected one itself, where alone it can be changed. */
export type AttachedPlace = Readonly<{
  ref: ResourceRef
  name: string
  purpose: string
  brought: DrbId | null
  readonly: boolean
  gave: Given
}>
export type Attached = Readonly<{ seen: Seen; places: readonly AttachedPlace[] }>
export type AttachInput = Readonly<{
  operation: AttachOperation
  request: string
  seen: Seen
  /** Given once the asker was told that others work with the same DRB. */
  way?: Way
}>
/** `stands`: what the consumer selects since; null when it is what it was. `unfinished`: what the kinds say is not done yet in what was taken away. */
export type AttachDone = Readonly<{
  changed: boolean
  stands: Selecting | null
  unfinished: readonly string[]
}>

/** What is attached to a consumer: not kept anywhere, but read each time from what it selected and that DRB. */
export interface DrbAttached {
  read(asker: Asker, consumer: string): Promise<Outcome<Attached>>
  change(
    asker: Asker,
    by: Actor,
    consumer: string,
    input: AttachInput,
  ): Promise<Outcome<AttachDone>>
}
