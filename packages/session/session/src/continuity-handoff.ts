import type { TenantId } from '@omne-harness/legal-identity'
import {
  deriveSessionOperation,
  lineOf,
  type CarriedState,
  type DurableEvidence,
  type HandoffBaton,
  type ProducerFact,
  type RecoveryTask,
  type RoutedInput,
  type SessionFaces,
  type SessionId,
  type SessionOperationId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { Lifecycle } from './lifecycle.ts'
import type { SchedulingPolicy } from './policy.ts'
import { sessionKey, type Scheduling, type SessionRef } from './scheduling.ts'

export type HandoffAnswer = 'done' | 'later'

/** Where a successor is created and its inputs taken in, under the identities a task fixes: the assembly knows how. */
export type ContinuityHandoffPort = Readonly<{
  create(
    input: Readonly<{
      tenant: TenantId
      origin: WorkSnapshot
      successor: SessionId
      operation: SessionOperationId
      baton: HandoffBaton
      carried: CarriedState
      basis: DurableEvidence
    }>,
  ): Promise<HandoffAnswer>
  forward(
    input: Readonly<{
      tenant: TenantId
      successor: SessionId
      value: Extract<RoutedInput, { kind: 'ordinary' }>
    }>,
  ): Promise<HandoffAnswer>
}>

export type ContinuityHandoffDrive = Readonly<{
  trigger(ref: SessionRef): void
  /** A Run of the session ended: a handoff that waits for it goes on at once. */
  runEnded(ref: SessionRef): void
}>

type Task = Extract<RecoveryTask, { kind: 'continuity-handoff' }>
type Fact = Extract<ProducerFact, { kind: 'continuity-handoff' }>
type Outcome = 'settled' | 'later' | 'waiting'
type Running = { again: boolean; waiting: AbortController | null }

const isSuccessor = ({ relation, line }: WorkSnapshot, origin: WorkSnapshot): boolean =>
  relation?.kind === 'handoff' && relation.origin === origin.session && line === lineOf(origin)

/** Drives the handoffs a session saved: the successor is created, the inputs forwarded, then the task settled. */
export function createContinuityHandoffDrive<P>(
  input: Readonly<{
    lifecycle: Lifecycle
    policy: SchedulingPolicy
    scheduling: Scheduling<P>
    maintainer: SessionFaces<P>
    port?: ContinuityHandoffPort | undefined
  }>,
): ContinuityHandoffDrive {
  const { lifecycle, policy, scheduling, maintainer, port } = input
  const running = new Map<string, Running>()
  const drives = new Map<string, number>()

  const accessOf = async (ref: SessionRef) => {
    const principal = await scheduling.principal('maintainer', ref)
    return 'failure' in principal ? null : { principal: principal.ok, ...ref }
  }

  const open = async (ref: SessionRef) => {
    const access = await accessOf(ref)
    if (lifecycle.closed || access === null) return null
    const snapshot = await maintainer.work.readWork(access)
    if ('failure' in snapshot) return null
    const tasks = snapshot.ok.tasks.filter(
      (task): task is Task => task.kind === 'continuity-handoff',
    )
    return { snapshot: snapshot.ok, tasks }
  }

  const forwardAll = async (
    origin: SessionRef,
    task: Task,
    bound: ContinuityHandoffPort,
  ): Promise<Outcome> => {
    const access = await accessOf(origin)
    if (access === null) return 'later'
    for (const id of task.forwarded) {
      const value = await maintainer.work.readInput({ ...access, input: id })
      if ('failure' in value) return 'later'
      const { successor } = task
      const forwarded = await bound.forward({ tenant: origin.tenant, successor, value: value.ok })
      if (forwarded !== 'done') return 'later'
    }
    return 'settled'
  }

  const successorOf = async (origin: WorkSnapshot, task: Task): Promise<WorkSnapshot | null> => {
    const access = await accessOf({ tenant: origin.tenant, session: task.successor })
    if (access === null) return null
    const read = await maintainer.work.readWork(access)
    return 'ok' in read && isSuccessor(read.ok, origin) ? read.ok : null
  }

  /** The successor is read back: only one of this origin counts, and only then is the task settled. */
  const settle = async (
    origin: SessionRef,
    snapshot: WorkSnapshot,
    task: Task,
  ): Promise<Outcome> => {
    const successor = await successorOf(snapshot, task)
    const access = await accessOf(origin)
    if (successor === null || access === null) return 'later'
    const fact: Fact = {
      kind: 'continuity-handoff',
      successor: task.successor,
      createOperation: task.createOperation,
      source: successor.source,
    }
    const operation = deriveSessionOperation({ kind: 'fact', fact })
    const received = await maintainer.reconciliation.receive({ ...access, operation, fact })
    return 'failure' in received ? 'later' : 'settled'
  }

  const drive = async (
    origin: SessionRef,
    snapshot: WorkSnapshot,
    task: Task,
    bound: ContinuityHandoffPort,
  ): Promise<Outcome> => {
    const created = await bound.create({
      tenant: origin.tenant,
      origin: snapshot,
      successor: task.successor,
      operation: task.createOperation,
      baton: task.baton,
      carried: task.carried ?? {},
      basis: task.basis,
    })
    // A creation that was committed and is made again may read an origin that changed since: the one there counts.
    if (created !== 'done' && (await successorOf(snapshot, task)) === null) return 'later'
    if (snapshot.handedOffRun !== undefined) return 'waiting'
    if ((await forwardAll(origin, task, bound)) !== 'settled') return 'later'
    return settle(origin, snapshot, task)
  }

  const round = async (origin: SessionRef): Promise<boolean> => {
    const found = await open(origin)
    if (found === null || port === undefined) return false
    let left = false
    for (const task of found.tasks) {
      const key = `${sessionKey(origin)}\u0000${task.createOperation}`
      const made = drives.get(key) ?? 0
      if (made >= policy.continuityHandoff.maxDrives || lifecycle.closed) continue
      drives.set(key, made + 1)
      const outcome = await drive(origin, found.snapshot, task, port)
      if (outcome === 'settled') drives.delete(key)
      else left = true
      // Waiting for the Run that handed off to end is not a failed attempt.
      if (outcome === 'waiting') drives.set(key, made)
    }
    return left
  }

  const run = async (origin: SessionRef, state: Running): Promise<void> => {
    for (;;) {
      state.again = false
      const left = await round(origin).catch(() => true)
      if (lifecycle.closed || (!left && !state.again)) return
      if (state.again) continue
      state.waiting = new AbortController()
      const { intervalMs } = policy.continuityHandoff
      const waited = await scheduling.wait(intervalMs, state.waiting.signal)
      state.waiting = null
      if (waited !== 'elapsed' && !state.again) return
    }
  }

  const goOn = (state: Running): void => {
    state.again = true
    state.waiting?.abort()
  }

  return {
    trigger(ref) {
      const key = sessionKey(ref)
      const state = running.get(key)
      if (state !== undefined) return goOn(state)
      const started: Running = { again: false, waiting: null }
      running.set(key, started)
      void lifecycle.track(run(ref, started).finally(() => running.delete(key)))
    },
    runEnded(ref) {
      const state = running.get(sessionKey(ref))
      if (state !== undefined) goOn(state)
    },
  }
}
