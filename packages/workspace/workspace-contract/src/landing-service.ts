import type { LandingEnd } from './copy-service.ts'
import type { LandingId, LineOfWork } from './copy-values.ts'
import type { InstanceId } from './values.ts'

export type LandingStep =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'more' }>
  | Readonly<{ kind: 'waiting'; untilMs: number }>
  | Readonly<{ kind: 'ended'; copy: InstanceId; end: LandingEnd }>
  /** Nothing is lost by it, and it is asked again later. */
  | Readonly<{ kind: 'hindered'; reason: string }>

export interface CopyLandings {
  due(limit: number): Promise<Readonly<{ sources: readonly InstanceId[]; nextMs: number | null }>>
  /** The next piece of work on one source. One at a time is at a source; whoever takes over from it just asks for the next. */
  step(source: InstanceId, signal?: AbortSignal): Promise<LandingStep>
}

/** Whoever said it is done and waits to hear what came of it, with nothing on record yet. */
export type LandingAttempt = Readonly<{ tenant: string; line: LineOfWork }>

/** How a landing went, in numbers and kinds alone. */
export type LandingFigures = Readonly<{
  tenant: string
  timesSentBack: number
  /** Null where nothing of it came to the source. */
  written: Readonly<{
    files: number
    rounds: number
    checked: 'passed' | 'no-check' | 'unchecked'
    untilRecordedMs: number
    writingMs: number
  }> | null
}>

/** What one process does for all copies: it lands what is asked for, and takes away what nobody needs any more. */
export interface CopyUpkeep extends CopyLandings {
  attemptAt(source: InstanceId): Promise<LandingAttempt | null>
  /** `open`: copies that may come to be done with, so they are looked at again. */
  tidy(): Promise<Readonly<{ owed: number; open: number }>>
  /** Lets go of what was kept for a time that is over. `nextMs`: when the next is; 0 where some is left now. */
  forget(): Promise<Readonly<{ nextMs: number | null }>>
  figuresOf(copy: InstanceId, landing: LandingId | null): Promise<LandingFigures | null>
}
