import type { RunId } from '@omne-harness/session-contract'
import type { SessionDiagnostic } from './diagnostics.ts'
import { sessionKey, type Scheduling, type SessionRef, type WaitResult } from './scheduling.ts'

/** What one try, made in the session's lane, came to: over (`undefined`), or to be made again. */
export type Tried = Again | undefined
export type Try = () => Promise<Tried>

export type Again = Readonly<{
  step: Extract<SessionDiagnostic['step'], 'invoke' | 'submit' | 'startRun' | 'finishRun'>
  run: RunId | null
  delay: number
  next: Try
  /** Set when another execution held the seat: the try to make as soon as that may have changed. */
  seat?: Try
}>

/** The tries of one session's advance. Each holds the lane; the wait before the next one does not, so what
 *  the refusing side needs meanwhile (a cancel on its way, a take-up) gets through. */
export type Backoff = Readonly<{
  /** Makes the tries one after another, until one is over. */
  run(ref: SessionRef, first: Try): Promise<void>
  /** Gives up the waits of the session; false when none was waiting. */
  interrupt(ref: SessionRef): boolean
  /** An execution moved on: a wait for its seat ends now. */
  seatMoved(ref: SessionRef): void
}>

type Waiting = Readonly<{ stop: AbortController; forSeat: boolean }>

/** One run of tries: what it waits in now, and what came while a try was under way and so may not have been read by it. */
type Tries = { waiting: Waiting | null; interrupted: boolean; seatMoved: boolean }

const SEAT = Symbol('the seat may be free')

export function createBackoff<P>(
  scheduling: Scheduling<P>,
  gaveUp: (ref: SessionRef, again: Again, result: Exclude<WaitResult, 'elapsed'>) => void,
): Backoff {
  const running = new Map<string, Set<Tries>>()
  const triesOf = (ref: SessionRef): readonly Tries[] => [...(running.get(sessionKey(ref)) ?? [])]

  const nextOf = async (ref: SessionRef, again: Again, tries: Tries): Promise<Try | null> => {
    const { delay, next, seat } = again
    if (tries.interrupted) return next
    if (tries.seatMoved && seat !== undefined) return seat
    const stop = new AbortController()
    tries.waiting = { stop, forSeat: seat !== undefined }
    const result = await scheduling.wait(delay, stop.signal)
    tries.waiting = null
    if (stop.signal.reason === SEAT && seat !== undefined) return seat
    if (result === 'elapsed') return next
    gaveUp(ref, again, result)
    return null
  }

  return {
    run: async (ref, first) => {
      const key = sessionKey(ref)
      const tries: Tries = { waiting: null, interrupted: false, seatMoved: false }
      const all = running.get(key) ?? new Set<Tries>()
      running.set(key, all.add(tries))
      try {
        for (let attempt: Try | null = first; attempt !== null;) {
          const now: Try = attempt
          const again: Tried = await scheduling.serial(key, () => {
            tries.interrupted = false
            tries.seatMoved = false
            return now()
          })
          attempt = again === undefined ? null : await nextOf(ref, again, tries)
        }
      } finally {
        all.delete(tries)
        if (all.size === 0) running.delete(key)
      }
    },
    interrupt: ref => {
      let waited = false
      for (const tries of triesOf(ref))
        if (tries.waiting === null) tries.interrupted = true
        else {
          waited = true
          tries.waiting.stop.abort()
        }
      return waited
    },
    seatMoved: ref => {
      for (const tries of triesOf(ref))
        if (tries.waiting === null) tries.seatMoved = true
        else if (tries.waiting.forSeat) tries.waiting.stop.abort(SEAT)
    },
  }
}
