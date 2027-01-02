import type { InstanceId } from '@omne-harness/workspace-contract'
import type {
  CopyRecord,
  LandingRecord,
  OwedTelling,
  SourceStanding,
  WorkInHand,
} from './copy-txn.ts'
import type { StoreAnswer, StoreRead } from './store.ts'
import type * as back from './transactions/coming-back.ts'
import type * as copies from './transactions/copies.ts'
import type * as landing from './transactions/landing.ts'
import type * as undoing from './transactions/undoing.ts'

/** Every script on copies and landings by its name: what it takes and what it answers. */
export type CopyScripts = Readonly<{
  'begin-copy': [copies.BeginCopyCommand, copies.BeginCopyResult]
  'copy-built': [copies.CopyBuiltCommand, copies.CopyBuiltResult]
  'close-copy': [copies.CloseCopyCommand, copies.CloseCopyResult]
  'copy-going': [copies.CopyGoingCommand, copies.CopyGoingResult]
  'copy-went': [copies.CopyWentCommand, copies.CopyWentResult]
  'bring-back': [back.BringBackCommand, back.BringBackResult]
  'came-back': [back.CameBackCommand, ReturnType<typeof back.cameBack>]
  'go-back': [back.GoBackCommand, ReturnType<typeof back.goBack>]
  'continue-copy': [back.ContinueCopyCommand, ReturnType<typeof back.continueCopy>]
  'round-begins': [copies.RoundBeginsCommand, ReturnType<typeof copies.roundBegins>]
  'take-in': [copies.TakeInCommand, copies.TakeInResult]
  'took-in': [copies.TookInCommand, ReturnType<typeof copies.tookIn>]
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
  'say-of-landing': [landing.SayOfLandingCommand, ReturnType<typeof landing.sayOfLanding>]
  'let-land': [landing.LetLandCommand, ReturnType<typeof landing.letLand>]
  'send-back': [landing.SendBackCommand, landing.SendBackResult]
  'end-landing': [landing.EndLandingCommand, landing.EndLandingResult]
  'ask-to-undo': [undoing.AskToUndoCommand, undoing.AskToUndoResult]
  'end-undoing': [undoing.EndUndoingCommand, undoing.EndUndoingResult]
  'sorted-out': [undoing.SortedOutCommand, ReturnType<typeof undoing.noteSortedOut>]
  'let-go': [copies.LetGoCommand, landing.Acted]
  'sort-out': [undoing.SortOutCommand, undoing.SortOutResult]
  'word-going': [undoing.WordGoingCommand, ReturnType<typeof undoing.wordGoing>]
  'word-taken': [undoing.WordTakenCommand, landing.Acted]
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
  landingsSorted(tenant: string, line: string): Promise<StoreRead<readonly LandingRecord[]>>
  tellingsOwed(limit: number): Promise<StoreRead<readonly OwedTelling[]>>
}
