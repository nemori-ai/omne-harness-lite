import { fail, succeed } from '@omne-harness/operation-result'
import {
  deriveSessionOperation,
  expectedRevision,
  type BoundedClose,
  type PausedRunOutcome,
  type Reply,
  type SessionFaces,
  type SessionWork,
} from '@omne-harness/session-contract'
import { OWNERS, unavailable } from './failures.ts'
import { sessionKey, type Scheduling, type SessionRef } from './scheduling.ts'

/** A changed revision means another commit landed between the read and the end; the end is read again. */
const ATTEMPTS = 3

export type Pausing<P> = Readonly<{ pauseRun: SessionWork<P>['pauseRun'] }>

/** The holder of a paused unit writes only the outcome of the open Run: it ends it as failed, and resumes nothing. */
export function createPausing<P>(
  input: Readonly<{
    scheduling: Scheduling<P>
    coordinator: SessionFaces<P>
    ended: (ref: SessionRef) => void
  }>,
): Pausing<P> {
  const { scheduling, coordinator, ended } = input

  const end: SessionWork<P>['pauseRun'] = async asked => {
    const { principal, tenant, session } = asked
    const bounded: BoundedClose = {
      kind: 'unit-paused',
      interruptions: asked.interruptions,
      traced: asked.traced,
    }
    for (let attempt = 1; ; attempt += 1) {
      const work = await coordinator.work.readWork({ principal, tenant, session })
      if ('failure' in work) return work
      if (work.ok.run.kind !== 'active') return succeed({ kind: 'no-open-run' })
      const { run } = work.ok.run
      const finished = await coordinator.work.finishRun({
        principal,
        tenant,
        session,
        operation: deriveSessionOperation({ kind: 'bounded-close', run, basis: bounded }),
        run,
        expected: expectedRevision(work.ok, 'finishRun'),
        bounded,
      })
      if (!('failure' in finished)) return succeed({ kind: 'ended', ...finished.ok })
      if (finished.failure.kind !== 'changed' || attempt === ATTEMPTS) return finished
    }
  }

  const pauseRun: SessionWork<P>['pauseRun'] = async asked => {
    const ref = { tenant: asked.tenant, session: asked.session }
    let answer: Awaited<Reply<PausedRunOutcome>> = fail(
      unavailable(OWNERS.session, 'the session closed before the paused Run was ended'),
    )
    try {
      await scheduling.pausing(ref, () =>
        scheduling.serial(sessionKey(ref), async () => {
          answer = await end(asked)
        }),
      )
      return answer
    } finally {
      ended(ref)
    }
  }

  return { pauseRun }
}
