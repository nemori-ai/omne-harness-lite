import type { LineSpan } from '@omne-harness/line-changes'
import type { FileContent } from './content.ts'
import type { SetAside } from './saving.ts'

/** `isTooLarge`: it was not read, and `content` holds nothing of it. */
export type FileVersion = Readonly<{ content: FileContent; version: string; isTooLarge?: true }>

/** Lines both sides changed, each in its own way. `now` is where they stand in the version read last. */
export type LineOverlap = Readonly<{
  id: number
  was: string
  draft: LineSpan
  now: LineSpan
  by: string | null
}>

export type Overlaps =
  | Readonly<{ kind: 'lines'; places: readonly [LineOverlap, ...LineOverlap[]] }>
  | Readonly<{ kind: 'whole'; id: number; was: FileContent; by: string | null }>

export type SaveRun = Readonly<{
  press: string
  writes: number
  mostWrites: number
  aside: SetAside | null
}>

export type Sent = Readonly<{ id: string; put: FileContent }>

/** `met`: the version a save was turned away for. What was read last is not what stands there. */
export type Looking = Readonly<{ kind: 'looking'; ticket: number; met: string | null }>

export type UnsettledSave = Sent & Readonly<{ run: SaveRun; before: FileVersion }>

/** `save`: the one the file had to be read for, as its source knew no more of it. */
export type SourceIncoming = Readonly<{
  kind: 'source'
  now: FileVersion
  by: string | null
  save: UnsettledSave | null
}>

export type Incoming =
  | SourceIncoming
  | Readonly<{ kind: 'aside'; content: FileContent; of: AsideSave }>

export type AsideSave = Readonly<{ aside: SetAside; save: UnsettledSave }>

/** `waiting`: a character is being composed, and nothing moves under it. */
export type TakingIn =
  | Readonly<{ kind: 'waiting'; base: FileContent; incoming: Incoming }>
  | Readonly<{
      kind: 'merging'
      ticket: number
      base: string
      draft: string
      now: string
      incoming: Incoming
    }>

export type Catching = Looking | TakingIn

export type Said =
  | Readonly<{ kind: 'saved'; withOthers: boolean }>
  | Readonly<{ kind: 'refused' | 'unavailable' | 'not-read'; reason: string }>
  /** `not-there`: the save did not come to the file. `not-caught-up`: what it met could not be read yet. */
  | Readonly<{ kind: 'keeps-changing' | 'not-there' | 'not-caught-up' }>
  | Readonly<{ kind: 'set-aside'; aside: SetAside; lines: readonly LineSpan[] }>

export type TakenOut = Readonly<{ after: number; count: number }>

export type OthersChange = Readonly<{
  by: string | null
  lines: readonly LineSpan[]
  takenOut: readonly TakenOut[]
}>

export type OthersStep = Readonly<{ from: FileContent; to: FileContent | null }>

export type SavedTakenOut = Readonly<{ was: string; at: LineSpan }>

export type LostLines = Readonly<{
  kind: 'over' | 'back'
  id: number
  saved: LineSpan
  mine: string
  draft: LineSpan
  now: LineSpan
  by: string | null
}>

export type JustSaved = Readonly<{
  mine: readonly LineSpan[]
  others: readonly OthersChange[]
}>

/** `isMet`: another wrote it into what was being saved, which was then taken back. Else an earlier change left it. */
export type Leftover = SetAside & Readonly<{ isMet?: true }>

export type DraftNotes = Readonly<{
  others: readonly OthersChange[]
  justSaved: JustSaved | null
  said: Said | null
  leftovers: readonly Leftover[]
  lost: readonly LostLines[]
}>

type Watched = Readonly<{
  read: FileVersion
  notes: DraftNotes
  isGone: boolean
  isComposing: boolean
  mergesByLines: boolean
  othersSteps: readonly OthersStep[]
  heard: readonly (string | null)[]
  savedLines: readonly LineSpan[]
  savedTakenOut: readonly SavedTakenOut[]
  lastTicket: number
}>

export type CleanFile = Watched &
  Readonly<{ kind: 'clean'; catching: Exclude<Catching, { kind: 'merging' }> | null }>

export type DraftedFile = Watched &
  Readonly<{ kind: 'drafted'; draft: FileContent; catching: Catching | null }>

export type OverlappingFile = Watched &
  Readonly<{
    kind: 'overlapping'
    draft: FileContent
    overlaps: Overlaps
    run: SaveRun | null
    catching: Catching | null
  }>

export type SavingFile = Watched &
  Readonly<{
    kind: 'saving'
    draft: FileContent
    run: SaveRun
    step:
      | Catching
      | Readonly<{ kind: 'composing' }>
      | (Sent & Readonly<{ kind: 'sending' }>)
      | Readonly<{ kind: 'reading-aside'; ticket: number; of: AsideSave }>
  }>

export type UnsureFile = Watched &
  Readonly<{
    kind: 'unsure'
    draft: FileContent
    run: SaveRun
    sent: Sent
    step:
      | Readonly<{ kind: 'asking'; times: number }>
      | Looking
      | Readonly<{
          kind: 'comparing'
          ticket: number
          base: string
          put: string
          incoming: SourceIncoming
        }>
    pressedAgain: SaveRun | null
  }>

export type FileDraft = CleanFile | DraftedFile | OverlappingFile | SavingFile | UnsureFile
