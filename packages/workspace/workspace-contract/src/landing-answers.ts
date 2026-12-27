import type { ChangedLines } from './copies.ts'
import type { CheckpointId, ClashKind, LandingId } from './copy-values.ts'
import type { RelativePath } from './files.ts'

export type FilesNamed = Readonly<{ count: number; first: readonly RelativePath[] }>

export type LandedThere =
  | Readonly<{ kind: 'named'; landing: LandingId; name: string }>
  | Readonly<{ kind: 'another-participant' }>

export type ClashMet = Readonly<{
  path: RelativePath
  kind: ClashKind
  lines: readonly ChangedLines[] | null
  /** The latest first. None: whoever wrote it did not land it, so it was written by a person or by a program. */
  with: readonly LandedThere[]
  /** The other side is not in the source: another wrote it in the instant the system did, and it was put aside by this name. */
  putAside: string | null
  /** What the copy has there now: its own as before, the other side's again, or both in one file between marks. */
  inCopy: 'own' | 'theirs' | 'both'
}>

export type Rework =
  | Readonly<{
      kind: 'clashing'
      clashes: readonly ClashMet[]
      count: number
      source: CheckpointId
    }>
  | Readonly<{ kind: 'markers-left'; files: FilesNamed }>
  /** The project has no check, and this came with the source: whether it still works is for the agent to see. */
  | Readonly<{ kind: 'brought-in'; files: FilesNamed; by: readonly LandedThere[] }>
  /** `brief`: the one line the run was summed up in; `said`: the end of what it printed. */
  | Readonly<{ kind: 'check-failed'; command: string; brief: string | null; said: string }>
  | Readonly<{ kind: 'unchecked'; command: string; reason: string }>
  | Readonly<{ kind: 'settings-unreadable'; file: RelativePath; reason: string }>
  | Readonly<{ kind: 'still-changing'; files: FilesNamed }>

export type CannotWrite =
  | 'link'
  | 'in-the-way'
  | 'too-large'
  | 'read-only'
  | 'shared'
  | 'file-system'
  | 'not-allowed'
  | 'changing'

export type FileNotWritten = Readonly<{ path: RelativePath; why: CannotWrite }>

/** Why a landing ended without being done. What it had written by then has a record of its own. */
export type LandingStop =
  | Readonly<{ kind: 'source-gone' | 'source-away' | 'copy-gone' | 'copy-away'; reason: string }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'other-branch'; now: string | null; was: string | null }>
  | Readonly<{ kind: 'under-way'; what: string }>
  | Readonly<{ kind: 'cannot-write'; files: readonly FileNotWritten[]; count: number }>
  | Readonly<{ kind: 'copy-cannot-take'; files: readonly FileNotWritten[]; count: number }>
  | Readonly<{ kind: 'no-room'; missingBytes: number | null }>
  | Readonly<{ kind: 'unsupported'; reason: string }>
  | Readonly<{ kind: 'source-keeps-changing' }>
  | Readonly<{ kind: 'out-of-time' }>
  /** Sent back once more than is allowed, or twice for the same. */
  | Readonly<{ kind: 'given-up'; rework: Rework }>

export type CopyWhy =
  | LandingStop
  | Rework
  | Readonly<{ kind: 'discarded'; repositoriesNotKept?: FilesNamed }>
  | Readonly<{ kind: 'all-landed' }>
  | Readonly<{ kind: 'not-built'; reason: string }>
