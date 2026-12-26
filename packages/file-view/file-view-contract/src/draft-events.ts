import type { FileContent } from './content.ts'
import type { FileDraft, FileVersion } from './draft-state.ts'
import type { MergeAnswer, MergeRequest } from './merging.ts'
import type { SaveAnswer, SaveOutcome, SaveRequest, SetAside } from './saving.ts'

export type LookAnswer =
  | Readonly<{ kind: 'found'; now: FileVersion }>
  | Readonly<{ kind: 'gone' }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

/** An answer carries the ticket or the identity of what was asked; one that nothing waits for any more changes nothing. */
export type DraftEvent =
  | Readonly<{ kind: 'typed'; draft: FileContent }>
  | Readonly<{ kind: 'composing'; isComposing: boolean }>
  | Readonly<{ kind: 'drawn'; mergesByLines: boolean }>
  | Readonly<{ kind: 'press'; press: string; mostWrites: number }>
  | Readonly<{ kind: 'discard' }>
  | Readonly<{ kind: 'heard'; by?: string }>
  | Readonly<{ kind: 'looked'; ticket: number; answer: LookAnswer }>
  | Readonly<{ kind: 'aside-read'; ticket: number; content: FileContent | null }>
  | Readonly<{ kind: 'merged'; ticket: number; answer: MergeAnswer }>
  | Readonly<{ kind: 'answered'; id: string; answer: SaveAnswer }>
  | Readonly<{ kind: 'outcome'; id: string; outcome: SaveOutcome }>
  | Readonly<{ kind: 'put-back'; id: number }>
  | Readonly<{ kind: 'let-be' }>

export type DraftTodo =
  /** `met`: a save was turned away for this version, so what was read last is no answer until the source has another. */
  | Readonly<{ kind: 'look'; ticket: number; met: string | null }>
  | Readonly<{ kind: 'read-aside'; ticket: number; aside: SetAside }>
  | Readonly<{ kind: 'merge'; ticket: number; request: MergeRequest }>
  | Readonly<{ kind: 'save'; request: SaveRequest }>
  /** `times`: how often it was asked already, for whoever asks to wait longer each time. */
  | Readonly<{ kind: 'ask'; id: string; times: number }>
  /** The draft changed other than by the person's typing. */
  | Readonly<{ kind: 'show'; from: FileContent; to: FileContent }>
  | Readonly<{ kind: 'point-to'; overlap: number }>

export type DraftStep = Readonly<{ state: FileDraft; todo: readonly DraftTodo[] }>
