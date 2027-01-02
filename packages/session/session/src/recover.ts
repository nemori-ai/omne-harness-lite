import type { Outcome } from '@omne-harness/operation-result'
import {
  deriveDriveOperation,
  deriveSessionOperation,
  expectedRevision,
  type AgentDrivePort,
  type DriveFailure,
  type DurableEvidence,
  type ExecutionStatus,
  type RunId,
  type SessionFaces,
  type SessionFailure,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { createOwedCounts, type Counts, type OwedCounts } from './counts.ts'
import type { SessionDependencies } from './dependencies.ts'
import type { SessionDiagnostic } from './diagnostics.ts'
import type { Advance } from './advance.ts'
import { messageOf, type DriveRefusal } from './failures.ts'
import { handedRun, type KnownHandovers } from './known-handovers.ts'
import type { Lifecycle } from './lifecycle.ts'
import type { SchedulingPolicy } from './policy.ts'
import { sessionKey, type Scheduling, type SessionRef } from './scheduling.ts'
import { sessionSlotReference } from './slot-reference.ts'
import { createUnanswered, type NoAnswer } from './unanswered.ts'

export type Joining = Readonly<{
  run: RunId
  execution: string
  handover: DurableEvidence
  grant: DurableEvidence
}>

export type Recovery = Readonly<{
  trigger(ref: SessionRef): void
  /** Has the Agent close out the execution records Runs that already ended left open: no attempt is made, no Run is opened (SE-44). */
  close(ref: SessionRef): void
  counts: OwedCounts
  /** Keeps the checks away from the session while `work` hands its run over and joins the new attempt. */
  holding<T>(ref: SessionRef, work: () => Promise<T>): Promise<T>
  /** Joins a granted attempt to the handed-over execution; false when it did not join now. */
  join(ref: SessionRef, port: AgentDrivePort, joining: Joining): Promise<boolean>
}>

type ActiveRun = Extract<WorkSnapshot['run'], { kind: 'active' }>

export function handsBack(status: ExecutionStatus): boolean {
  if (status.state === 'suspended') return true
  return status.state === 'open' && status.attachment === 'active' && status.lost !== null
}

export function currentDrive<P>(dependencies: SessionDependencies<P>): AgentDrivePort | null {
  try {
    return dependencies.agentDrive.current()
  } catch {
    return null
  }
}

export async function outbound<T>(
  call: () => Promise<Outcome<T, DriveFailure>>,
): Promise<Outcome<T, DriveFailure>> {
  try {
    return await call()
  } catch (error) {
    return { failure: { kind: 'unavailable', diagnostic: `the port threw: ${messageOf(error)}` } }
  }
}

const transient = (failure: DriveFailure): boolean =>
  failure.kind === 'unavailable' || failure.kind === 'busy' || failure.kind === 'commit-unknown'

type Step = SessionDiagnostic['step']

function reportsOf(lifecycle: Lifecycle) {
  const report = (
    { tenant, session }: SessionRef,
    step: Step,
    run: RunId | null,
    failure: SessionFailure | DriveFailure,
  ): void => {
    if (lifecycle.closed) return
    const [reason, detail] = [failure.kind, JSON.stringify(failure)]
    lifecycle.diagnose({ owner: 'C2', step, tenant, session, run, reason, detail, failure })
  }
  /** What a failed step leaves: a passing failure goes to the next check, a definite one is reported here. */
  const left = (
    ref: SessionRef,
    step: Step,
    run: RunId | null,
    failure: DriveFailure,
  ): NoAnswer | null => {
    if (transient(failure)) return { step, run, failure }
    report(ref, step, run, failure)
    return null
  }
  return { report, left }
}

export function createRecovery<P>(
  input: Readonly<{
    dependencies: SessionDependencies<P>
    lifecycle: Lifecycle
    policy: SchedulingPolicy
    scheduling: Scheduling<P>
    coordinator: SessionFaces<P>
    known: KnownHandovers
    closeRefused: Advance['closeRefused']
  }>,
): Recovery {
  const { dependencies, lifecycle, scheduling, coordinator, known, closeRefused } = input
  const held = new Map<string, number>()
  const { unansweredChecks } = input.policy.recoveryScan
  const counts = createOwedCounts()
  const notTakenUp = createUnanswered(lifecycle, unansweredChecks, counts.run)
  const notClosedOut = createUnanswered(lifecycle, unansweredChecks, counts.record)

  const { report, left } = reportsOf(lifecycle)

  const claimedGrant = async (
    ref: SessionRef,
    principal: P,
    snapshot: WorkSnapshot,
    run: ActiveRun,
    handover: DurableEvidence,
  ): Promise<Outcome<DurableEvidence | null, SessionFailure>> => {
    const instance = sessionSlotReference(ref.session, run.adoption)
    const operation = deriveSessionOperation({
      kind: 'claim',
      run: run.run,
      instance,
      continuity: handover,
    })
    const known = await coordinator.work.queryOperation({ principal, ...ref, operation })
    if ('failure' in known) return known
    if (known.ok.kind === 'committed') return { ok: known.ok.receipt.source }
    const claimed = await coordinator.work.claim({
      principal,
      ...ref,
      operation,
      run: run.run,
      instance,
      continuity: handover,
      expected: expectedRevision(snapshot, 'claim'),
    })
    if ('ok' in claimed) return { ok: claimed.ok.receipt.source }
    if (!['stale-advance', 'changed', 'conflict'].includes(claimed.failure.kind))
      report(ref, 'claim', run.run, claimed.failure)
    return { ok: null }
  }

  const closeRun = async (ref: SessionRef, run: RunId, refusal: DriveRefusal): Promise<void> => {
    const principal = await scheduling.principal('coordinator', ref)
    if ('failure' in principal) return
    const snapshot = await coordinator.work.readWork({ principal: principal.ok, ...ref })
    if ('failure' in snapshot) return
    const active = snapshot.ok.run
    if (active.kind === 'active' && active.run === run && active.advance !== null)
      await closeRefused(ref, active.advance, refusal)
  }

  const resume = async (
    ref: SessionRef,
    port: AgentDrivePort,
    { run, execution, handover, grant }: Joining,
  ): Promise<'joined' | NoAnswer | null> => {
    if (scheduling.paused(ref)) return null
    const resumed = await outbound(() =>
      port.resume({
        ...ref,
        execution,
        operation: deriveDriveOperation({ kind: 'resume', execution, grant }),
        recovery: handover,
        grant,
      }),
    )
    if ('ok' in resumed) return 'joined'
    if (resumed.failure.kind !== 'refused') return left(ref, 'resume', run, resumed.failure)
    await closeRun(ref, run, resumed.failure)
    return null
  }

  const takeUp = async (
    ref: SessionRef,
    port: AgentDrivePort,
    principal: P,
    snapshot: WorkSnapshot,
    run: ActiveRun,
    handover: DurableEvidence,
  ): Promise<NoAnswer | null> => {
    const grant = await claimedGrant(ref, principal, snapshot, run, handover)
    if ('failure' in grant) return { step: 'claim', run: run.run, failure: grant.failure }
    if (grant.ok === null) return null
    const { execution } = run.execution
    const joining = { run: run.run, execution, handover, grant: grant.ok }
    const resumed = await resume(ref, port, joining)
    return resumed === 'joined' ? null : resumed
  }

  const check = async (ref: SessionRef): Promise<NoAnswer | 'no-port' | null> => {
    if (held.has(sessionKey(ref)) || scheduling.paused(ref)) return null
    const port = currentDrive(dependencies)
    if (port === null) return 'no-port'
    const principal = await scheduling.principal('coordinator', ref)
    if ('failure' in principal) return null
    const snapshot = await coordinator.work.readWork({ principal: principal.ok, ...ref })
    if ('failure' in snapshot) return null
    const run = handedRun(snapshot.ok, known.of(ref, snapshot.ok))
    if (run === null) return null
    const { advance } = run
    if (advance === null) return null
    const execution = run.execution.execution
    const status = await outbound(() => port.inspect({ ...ref, execution }))
    // A record settled already: how the execution ended comes to the session by the log.
    if ('failure' in status)
      return status.failure.kind === 'terminal'
        ? null
        : left(ref, 'inspect', run.run, status.failure)
    if (!handsBack(status.ok) || scheduling.paused(ref)) return null
    const handover = await outbound(() =>
      port.detach({
        ...ref,
        execution,
        operation: deriveDriveOperation({ kind: 'detach', execution, advance }),
        advance,
      }),
    )
    if ('failure' in handover) return left(ref, 'detach', run.run, handover.failure)
    return takeUp(ref, port, principal.ok, snapshot.ok, run, handover.ok)
  }

  return {
    trigger: askedAgain(lifecycle, scheduling, input.policy, counts.asked, async ref => {
      const came = await check(ref)
      if (came !== 'no-port') notTakenUp(ref, came)
      return came === null
    }),
    close: absorbing(
      lifecycle,
      scheduling,
      async ref => void notClosedOut(ref, await closeOut(ref, currentDrive(dependencies), left)),
    ),
    counts,
    holding: holdingOf(held),
    join: async (ref, port, joining) => (await resume(ref, port, joining)) === 'joined',
  }
}

async function closeOut(
  ref: SessionRef,
  port: AgentDrivePort | null,
  left: ReturnType<typeof reportsOf>['left'],
): Promise<NoAnswer | null> {
  if (port === null) return null
  const closed = await outbound(() => port.close(ref))
  return 'failure' in closed ? left(ref, 'close', null, closed.failure) : null
}

function holdingOf(held: Map<string, number>): Recovery['holding'] {
  return async (ref, work) => {
    const key = sessionKey(ref)
    held.set(key, (held.get(key) ?? 0) + 1)
    try {
      return await work()
    } finally {
      const left = (held.get(key) ?? 1) - 1
      if (left === 0) held.delete(key)
      else held.set(key, left)
    }
  }
}

/** The Agent may come up after the first check: until one is answered, the first ones are made again before the scan comes round. */
function askedAgain<P>(
  lifecycle: Lifecycle,
  scheduling: Scheduling<P>,
  { recoveryScan: { periodMs, startupRetryDelaysMs } }: SchedulingPolicy,
  made: Counts,
  isAnswered: (ref: SessionRef) => Promise<boolean>,
): (ref: SessionRef) => void {
  const sooner = startupRetryDelaysMs.filter(delay => delay < periodMs)
  const trigger = absorbing(lifecycle, scheduling, async ref => {
    if (await isAnswered(ref)) return made.drop(ref)
    const count = made.more(ref)
    const delay = sooner[count.times - 1]
    if (delay === undefined) return
    lifecycle.spawn(async () => {
      if ((await scheduling.wait(delay)) === 'elapsed' && made.stands(ref, count)) trigger(ref)
    })
  })
  return trigger
}

function absorbing<P>(
  lifecycle: Lifecycle,
  scheduling: Scheduling<P>,
  check: (ref: SessionRef) => Promise<void>,
): (ref: SessionRef) => void {
  const triggers = new Map<string, { again: boolean }>()
  return ref => {
    if (lifecycle.closed) return
    const key = sessionKey(ref)
    const inFlight = triggers.get(key)
    if (inFlight !== undefined) {
      inFlight.again = true
      return
    }
    const state = { again: false }
    triggers.set(key, state)
    lifecycle.spawn(async () => {
      try {
        do {
          state.again = false
          await scheduling.serial(key, () => check(ref))
        } while (state.again && !lifecycle.closed)
      } finally {
        triggers.delete(key)
      }
    })
  }
}
