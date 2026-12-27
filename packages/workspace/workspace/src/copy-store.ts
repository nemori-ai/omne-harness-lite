import type { InstanceId } from '@omne-harness/workspace-contract'
import type {
  CopyRecord,
  LandingRecord,
  OwedTelling,
  SourceStanding,
  WorkInHand,
} from './copy-txn.ts'
import type { StoreAnswer, StoreRead } from './store.ts'
import type * as copies from './transactions/copies.ts'
import type * as landing from './transactions/landing.ts'

/** Every script on copies and landings by its name: what it takes and what it answers. */
export type CopyScripts = Readonly<{
  'begin-copy': [copies.BeginCopyCommand, copies.BeginCopyResult]
  'copy-built': [copies.CopyBuiltCommand, copies.CopyBuiltResult]
  'close-copy': [copies.CloseCopyCommand, copies.CloseCopyResult]
  'copy-last': [copies.LastOfCopyCommand, copies.CopyClearedResult]
  'copy-cleared': [copies.CopyClearedCommand, copies.CopyClearedResult]
  'change-base': [copies.ChangeBaseCommand, copies.ChangeBaseResult]
  'ask-to-land': [landing.AskToLandCommand, landing.AskToLandResult]
  'call-away': [landing.CallAwayCommand, ReturnType<typeof landing.callAway>]
  'next-turn': [landing.NextTurnCommand, landing.NextTurnResult]
  'holds-let-go': [landing.HoldsLetGoCommand, landing.Acted]
  'want-check': [landing.WantCheckCommand, landing.Acted | landing.NotInPlace]
  'check-ended': [landing.CheckEndedCommand, Readonly<{ kind: 'taken' | 'not-wanted' }>]
  'note-taking': [landing.NoteTakingCommand, landing.Acted | landing.NotInPlace]
  'taken-in': [landing.TakenInCommand, landing.Acted | landing.NotInPlace]
  'record-work': [landing.RecordWorkCommand, landing.Acted | landing.NotInPlace]
  'note-work': [landing.NoteWorkCommand, landing.Acted | landing.NotInPlace]
  'send-back': [landing.SendBackCommand, landing.SendBackResult]
  'end-landing': [landing.EndLandingCommand, landing.EndLandingResult]
  'ask-to-undo': [landing.AskToUndoCommand, landing.AskToUndoResult]
  'end-undoing': [landing.EndUndoingCommand, landing.EndLandingResult]
  'let-go': [copies.LetGoCommand, landing.Acted]
  'telling-taken': [Readonly<{ telling: string }>, landing.Acted]
}>
export type CopyScriptName = keyof CopyScripts

export type LandingsDue = Readonly<{
  sources: readonly InstanceId[]
  /** When the next one is, of those that are not yet. */
  nextMs: number | null
}>

/** What was kept for a time that is over: landings, and copies that are closed and cleared, but for one another copy comes from, which tells where that one is not to write. */
export type KeptOver = Readonly<{
  landings: readonly LandingRecord[]
  copies: readonly CopyRecord[]
  /** When the next one is, of those that are not yet. */
  nextMs: number | null
}>

export interface CopyRecords {
  onCopies<N extends CopyScriptName>(
    script: N,
    command: CopyScripts[N][0],
  ): Promise<StoreAnswer<CopyScripts[N][1]>>

  copy(copy: string): Promise<StoreRead<CopyRecord | null>>
  copiesIn(workspace: string): Promise<StoreRead<readonly CopyRecord[]>>
  /** Whose directory may be there still, whatever their state. */
  copiesLaidOut(limit: number): Promise<StoreRead<readonly CopyRecord[]>>
  copiesFor(tenant: string, line: string): Promise<StoreRead<readonly CopyRecord[]>>
  sourceAt(
    source: string,
  ): Promise<StoreRead<Readonly<{ standing: SourceStanding | null; work: WorkInHand | null }>>>
  /** The latest first, before that position when one is given. */
  landings(
    source: string,
    before: number | null,
    limit: number,
  ): Promise<StoreRead<readonly LandingRecord[]>>
  landing(landing: string): Promise<StoreRead<LandingRecord | null>>
  keptOver(atMs: number, limit: number): Promise<StoreRead<KeptOver>>
  landingsDue(atMs: number, limit: number): Promise<StoreRead<LandingsDue>>
  tellingsOwed(limit: number): Promise<StoreRead<readonly OwedTelling[]>>
}
