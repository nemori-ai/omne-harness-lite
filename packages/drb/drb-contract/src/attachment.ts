import type { NamedChange } from './change.ts'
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
/** One mark that keeps a consumer from writing somewhere, whatever it has attached since. `attached`: the place is attached to it now. `over`: which of the directories asked for it keeps from being written, and whether that is all it keeps. A shown one has the `ref` a person says may be written to let go of it, left out when only its mark names it. */
export type HeldMark = Readonly<{
  mark: string
  name: string
  directories: readonly string[]
  attached: boolean
  over: readonly Readonly<{ directory: string; whole: boolean }>[]
  why?: string
  instead?: string
}>
export type ShownMark = HeldMark & Readonly<{ ref?: ResourceRef }>
export type Attached = Readonly<{
  seen: Seen
  drb: (Titled & Readonly<{ named: boolean }>) | null
  places: readonly AttachedPlace[]
  held: readonly ShownMark[]
}>
export type AttachInput = Readonly<{
  operation: AttachOperation
  request: string
  seen?: Seen
  way?: Way
  frees?: readonly string[]
}>
export type AttachAdjust = Readonly<{ change: NamedChange; revision?: number; request: string }>
export type AttachMake = Readonly<{
  purpose: string
  scope: string
  add: readonly NewMember[]
  derive?: Pick<DeriveInput, 'from' | 'keep' | 'reference'>
  request: string
}>
export type AttachForNew = Readonly<{ places: readonly ResourceRef[]; request: string }>
export type AttachAnother = Readonly<{
  from: DrbId
  put: readonly Readonly<{ at: MemberPath; ref: ResourceRef }>[]
  leave: readonly MemberPath[]
  request: string
}>
export type PlaceRefused = Readonly<{ at: number; code: string; reason: string; next: string }>
export type MadeForNew = Readonly<{ kind: 'made' | 'recalled'; drb: DrbId }>
export type ForNew =
  | MadeForNew
  | Readonly<{ kind: 'nothing-made'; places: readonly PlaceRefused[] }>
export type StillReading = Readonly<{
  place: string
  mark: string
  marked: string
  why?: string
  instead?: string
}>
/** `stands`: what the consumer selects since; null when it is what it was. `along`: the others that select or reach the same DRB, when that one has a name: it changed for them too. `unfinished`: what the kinds say is not done yet in what was taken away. `freed`: the marks let go of, by the names of their places. */
export type AttachDone = Readonly<{
  changed: boolean
  stands: Selecting | null
  along: readonly string[]
  unfinished: readonly string[]
  freed: readonly string[]
  still: readonly StillReading[]
}>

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
  make(asker: Asker, by: Actor, consumer: string, input: AttachMake): Promise<Outcome<AttachDone>>
  forNew(asker: Asker, by: Actor, consumer: string, input: AttachForNew): Promise<Outcome<ForNew>>
  another(
    asker: Asker,
    by: Actor,
    consumer: string,
    input: AttachAnother,
  ): Promise<Outcome<MadeForNew>>
}
