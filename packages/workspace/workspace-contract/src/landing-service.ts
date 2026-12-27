import type { LandingEnd } from './copy-service.ts'
import type { Rework } from './landing-answers.ts'
import type { LandingWord, WordTaken } from './landed-service.ts'
import type { LandingId, LineOfWork } from './copy-values.ts'
import type { InstanceId } from './values.ts'

export type LandingStep =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'more' }>
  | Readonly<{ kind: 'waiting'; untilMs: number }>
  | Readonly<{ kind: 'ended'; copy: InstanceId; end: LandingEnd }>
  | Readonly<{ kind: 'hindered'; reason: string }>

export interface CopyLandings {
  due(limit: number): Promise<Readonly<{ sources: readonly InstanceId[]; nextMs: number | null }>>
  /** The next piece of work on one source. One at a time is at a source; whoever takes over from it just asks for the next. */
  step(source: InstanceId, signal?: AbortSignal): Promise<LandingStep>
}

/** Whoever said it is done and waits to hear what came of it, with nothing on record yet. */
export type LandingAttempt = Readonly<{ tenant: string; line: LineOfWork }>

export type LandingFigures = Readonly<{
  tenant: string
  timesSentBack: number
  sentBackFor: Readonly<Partial<Record<Rework['kind'], number>>>
  written: Readonly<{
    files: number
    rounds: number
    checked: 'passed' | 'no-check' | 'unchecked'
    untilRecordedMs: number
    queuedMs: number
    takingInMs: number
    checkingMs: number
    writingMs: number
  }> | null
}>

export interface CopyUpkeep extends CopyLandings {
  attemptAt(source: InstanceId): Promise<LandingAttempt | null>
  /** `open`: copies that may come to be done with, so they are looked at again. */
  tidy(): Promise<Readonly<{ owed: number; open: number }>>
  /** Lets go of what was kept for a time that is over. `nextMs`: when the next is; 0 where some is left now. */
  forget(): Promise<Readonly<{ nextMs: number | null }>>
  /** Word that no session was told of yet. */
  words(limit: number): Promise<readonly LandingWord[]>
  /** Asked before a line is told: false, if another word took its place by then. */
  wordGoing(telling: string, line: LineOfWork): Promise<boolean>
  wordTaken(telling: string, taken: WordTaken): Promise<void>
  figuresOf(copy: InstanceId, landing: LandingId | null): Promise<LandingFigures | null>
}
