import type {
  LandedThere,
  ClashMet,
  CopyWhy,
  FilesNamed,
  LandingStop,
  Rework,
} from './landing-answers.ts'
import type { CopyView } from './copy-service.ts'
import type { LandingId } from './copy-values.ts'
import type { Piece } from './landed-service.ts'
import type { RelativePath } from './files.ts'

/** Where a copy is, by its own records. Whether its line still works is for whoever knows the sessions. `why` of an open one: what its last landing stopped at. */
export type CopyStage =
  | Readonly<{ kind: 'building' | 'taking-in' | 'writing' }>
  | Readonly<{ kind: 'open'; why: LandingStop | null; notYet: string | null }>
  | Readonly<{ kind: 'waiting'; ahead: number }>
  | Readonly<{ kind: 'checking'; command: string; sinceMs: number }>
  | Readonly<{ kind: 'rework'; why: Rework; timesSentBack: number; isPartly: boolean }>
  | Readonly<{ kind: 'unfinished'; why: LandingStop }>
  | Readonly<{ kind: 'closed'; why: CopyWhy; keptUntilMs: number }>

/** What happened to a copy, for whoever draws its line. */
export type CopyMark = Readonly<{ atMs: number }> &
  (
    | Readonly<{
        kind: 'took'
        files: FilesNamed
        by: readonly LandedThere[]
        notTaken: readonly ClashMet[]
      }>
    | Readonly<{ kind: 'sent-back'; why: Rework['kind'] }>
    | Readonly<{ kind: 'landed'; landing: LandingId }>
  )

export type CopyDetail = CopyView &
  Readonly<{
    tenant: string
    isOwn: boolean
    /** Whoever asks may discard it, and bring it back. */
    mayDiscard: boolean
    startedAtMs: number
    stage: CopyStage
    /** By whom it was brought in last, where the agent is to look at that. */
    broughtBy: readonly LandedThere[]
    marks: readonly CopyMark[]
    landed: Readonly<{ landing: LandingId; isOut: boolean }> | null
  }>

export type CopyPlace = Pick<ClashMet, 'path' | 'kind' | 'with' | 'inCopy'> &
  Readonly<{ path: RelativePath; sides: Readonly<{ own: Piece; theirs: Piece }> | null }>
