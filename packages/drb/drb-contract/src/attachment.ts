import type { NamedChange } from './adjust.ts'
import type { AttachOperation, Seen, Selecting } from './attached.ts'
import type { Way } from './attaching.ts'
import type { Asker, DirectoryRoot } from './resource.ts'
import type { DeriveInput, NewMember, Outcome } from './services.ts'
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
type Titled = Readonly<{ drb: DrbId; title: string }>
/** One place attached to a consumer, in their order: the first is the main one. `brought`: the DRB it is written in when that is not the selected one itself, where alone it can be changed. */
export type AttachedPlace = Readonly<{
  ref: ResourceRef
  role: Role
  brought: Titled | null
  readonly: boolean
  gave: Given
}>
/** `drb`: the one they are kept in; `named` is not so for one that is only for this consumer. */
export type Attached = Readonly<{
  seen: Seen
  drb: (Titled & Readonly<{ named: boolean }>) | null
  places: readonly AttachedPlace[]
}>
export type AttachInput = Readonly<{
  operation: AttachOperation
  request: string
  /** Left out, it is done over whatever is attached. */
  seen?: Seen
  /** Given once the asker was told that others work with the same DRB. */
  way?: Way
}>
/** `revision`: of the DRB that was seen to be selected; left out, whatever is attached is changed. */
export type AttachAdjust = Readonly<{ change: NamedChange; revision?: number; request: string }>
/** What a consumer is to have beside what it selected by itself: these, and what is taken from a DRB. */
export type AttachMake = Readonly<{
  purpose: string
  scope: string
  add: readonly NewMember[]
  derive?: Pick<DeriveInput, 'from' | 'keep' | 'reference'>
  request: string
}>
/** `stands`: what the consumer selects since; null when it is what it was. `along`: the others that select or reach the same DRB, when that one has a name: it changed for them too. `unfinished`: what the kinds say is not done yet in what was taken away. */
export type AttachDone = Readonly<{
  changed: boolean
  stands: Selecting | null
  along: readonly string[]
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
  /** Several changes in one, as an adjustment of a DRB takes them. A DRB others use too changes for them along. */
  adjust(
    asker: Asker,
    by: Actor,
    consumer: string,
    input: AttachAdjust,
  ): Promise<Outcome<AttachDone>>
  /** Attaches several at once to a consumer that has no DRB, or a copy of one in place of what it has. */
  make(asker: Asker, by: Actor, consumer: string, input: AttachMake): Promise<Outcome<AttachDone>>
}
