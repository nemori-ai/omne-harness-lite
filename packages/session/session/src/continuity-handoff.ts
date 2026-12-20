import type { TenantId } from '@omne-harness/legal-identity'
import {
  deriveSessionOperation,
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
      basis: DurableEvidence
    }>,
  ): Promise<HandoffAnswer>
  forward(
    input: Readonly<{
      tenant: TenantId
      successor: SessionId
      operation: SessionOperationId
      value: Extract<RoutedInput, { kind: 'ordinary' }>
    }>,
  ): Promise<HandoffAnswer>
}>

export type ContinuityHandoffDrive = Readonly<{ trigger(ref: SessionRef): void }>

type Task = Extract<RecoveryTask, { kind: 'continuity-handoff' }>
type Fact = Extract<ProducerFact, { kind: 'continuity-handoff' }>
type Outcome = 'settled' | 'later' | 'waiting'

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
  const running = new Map<string, { again: boolean }>()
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
      const operation = deriveSessionOperation({
        kind: 'continuity-forward',
        successor: task.successor,
        input: id,
      })
      const forwarded = await bound.forward({
        tenant: origin.tenant,
        successor: task.successor,
        operation,
        value: value.ok,
      })
      if (forwarded !== 'done') return 'later'
    }
    return 'settled'
  }

  /** The successor is read back: only one of this origin counts, and only then is the task settled. */
  const settle = async (origin: SessionRef, task: Task): Promise<Outcome> => {
    const successor = await accessOf({ tenant: origin.tenant, session: task.successor })
    const access = await accessOf(origin)
    if (successor === null || access === null) return 'later'
    const read = await maintainer.work.readWork(successor)
    if ('failure' in read) return 'later'
    const { relation } = read.ok
    if (relation?.kind !== 'handoff' || relation.origin !== origin.session) return 'later'
    const fact: Fact = {
      kind: 'continuity-handoff',
      successor: task.successor,
      createOperation: task.createOperation,
      source: read.ok.source,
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
  ) => {
    const created = await bound.create({
      tenant: origin.tenant,
      origin: snapshot,
      successor: task.successor,
      operation: task.createOperation,
      baton: task.baton,
      basis: task.basis,
    })
    if (created !== 'done') return 'later'
    if (task.held.length > 0) return 'waiting'
    if ((await forwardAll(origin, task, bound)) !== 'settled') return 'later'
    return settle(origin, task)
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

  const run = async (origin: SessionRef, state: { again: boolean }): Promise<void> => {
    for (;;) {
      state.again = false
      const left = await round(origin).catch(() => true)
      if (lifecycle.closed || (!left && !state.again)) return
      if (state.again) continue
      const waited = await scheduling.wait(policy.continuityHandoff.intervalMs, lifecycle.signal)
      if (waited !== 'elapsed') return
    }
  }

  return {
    trigger(ref) {
      const key = sessionKey(ref)
      const state = running.get(key)
      if (state !== undefined) {
        state.again = true
        return
      }
      const started = { again: false }
      running.set(key, started)
      void lifecycle.track(run(ref, started).finally(() => running.delete(key)))
    },
  }
}
