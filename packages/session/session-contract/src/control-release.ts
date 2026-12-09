import { backgroundCalls } from './call-control.ts'
import { recordsOf } from './call-settlement.ts'
import type { SessionCallRecord, SessionCallRegistration } from './call-values.ts'
import { runCancelledBy } from './decision-support.ts'
import type { SessionAttemptRecord, SessionHistoryIndex } from './history-values.ts'
import type { AttemptId, RunId } from './identity.ts'
import { equalValue } from './session-validation.ts'
import type { ControlProgress, ProducerRef, WorkSnapshot } from './values.ts'

/** `read-out`: it ended and Session read through its end, or its record was swept: its events bring nothing more. */
export type ExecutionStanding = 'read-out' | 'open' | 'unknown'

export function executionStanding(
  index: SessionHistoryIndex | undefined,
  execution: string,
): ExecutionStanding {
  if (index === undefined) return 'unknown'
  if (index.settled.some(item => item.execution === execution)) return 'read-out'
  const held = index.executions.find(item => item.execution === execution)
  if (held === undefined) return 'unknown'
  const { ended } = held
  return ended !== null && BigInt(held.readThrough) >= BigInt(ended.sequence) ? 'read-out' : 'open'
}

export const attemptOf = (registration: SessionCallRegistration): AttemptId | null =>
  registration.kind === 'tool-intent'
    ? registration.initiatingAttempt
    : registration.binding.initiatingAttempt

function runOf(snapshot: WorkSnapshot, control: ControlProgress, owned: Owned): RunId | null {
  const { target } = control
  if (target.kind === 'run') return target.run
  if (target.kind === 'session') return runCancelledBy(snapshot, control.operation)
  return owned.producer(target.producer) ? owned.run : null
}

type Owned = Readonly<{
  run: RunId
  record(record: SessionCallRecord): boolean
  producer(producer: ProducerRef): boolean
}>

function ownedBy(
  snapshot: WorkSnapshot,
  run: RunId,
  attempts: readonly SessionAttemptRecord[],
): Owned {
  const mine = new Set(attempts.filter(item => item.run === run).map(item => item.attempt))
  const background = backgroundCalls(snapshot)
  const record = ({ registration }: SessionCallRecord): boolean => {
    const attempt = attemptOf(registration)
    return attempt !== null && mine.has(attempt)
  }
  return {
    run,
    record,
    producer: producer => {
      const records = recordsOf(snapshot, producer)
      const held = background.some(item => equalValue(item, producer))
      return !held && records.length > 0 && records.every(record)
    },
  }
}

/** The controls a read-out execution can no longer answer: what they await of the calls of its Run is released, and one of that Run with nothing left is reconciled. */
export function releasedControls(
  snapshot: WorkSnapshot,
  run: RunId,
  attempts: readonly SessionAttemptRecord[],
): readonly ControlProgress[] {
  const owned = ownedBy(snapshot, run, attempts)
  const waited = (consumption: string): boolean =>
    (snapshot.callRegistrations ?? []).some(
      item => item.consumption === consumption && owned.record(item),
    )
  return snapshot.controls.flatMap(control => {
    if (control.state === 'reconciled') return []
    const pending = control.pending.filter(producer => !owned.producer(producer))
    const waits = control.pendingUnassociatedWaiting?.filter(wait => !waited(wait.consumption))
    const done =
      pending.length === 0 && (waits ?? []).length === 0 && runOf(snapshot, control, owned) === run
    const next: ControlProgress = {
      ...control,
      pending,
      ...(waits === undefined ? {} : { pendingUnassociatedWaiting: waits }),
      state: done ? 'reconciled' : control.state,
    }
    return equalValue(next, control) ? [] : [next]
  })
}
