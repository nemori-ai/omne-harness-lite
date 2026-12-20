import {
  deriveSessionOperation,
  type ProducerFact,
  type RecoveryTask,
  type SessionFaces,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { Lifecycle } from './lifecycle.ts'
import type { SchedulingPolicy } from './policy.ts'
import { sessionKey, type Scheduling, type SessionRef } from './scheduling.ts'

export type TaskDrive = Readonly<{ trigger(ref: SessionRef): void }>

/** What one step on a task came to: nothing to record yet, or a fact, after which the task may still be open. */
export type TaskStep =
  | Readonly<{ kind: 'later' }>
  | Readonly<{ kind: 'record'; fact: ProducerFact; open: boolean }>

export const LATER: TaskStep = Object.freeze({ kind: 'later' })

export type DrivenTask = Readonly<{ key: string; step(): Promise<TaskStep> }>

/** The tasks of one kind a session has saved, each with the step that drives it once. */
export type TaskKind = (session: SessionRef, snapshot: WorkSnapshot) => readonly DrivenTask[]

const DRIVEN: ReadonlySet<RecoveryTask['kind']> = new Set(['cascade', 'scope-release'])

export const hasDrivenTask = (snapshot: WorkSnapshot): boolean =>
  snapshot.tasks.some(task => DRIVEN.has(task.kind))

/** One loop per session; a task is driven at most `maxDrives` times between two facts it records. */
export function createTaskDrive<P>(
  input: Readonly<{
    lifecycle: Lifecycle
    policy: SchedulingPolicy
    scheduling: Scheduling<P>
    maintainer: SessionFaces<P>
    kinds: readonly TaskKind[]
  }>,
): TaskDrive {
  const { lifecycle, policy, scheduling, maintainer, kinds } = input
  const running = new Map<string, { again: boolean }>()
  const drives = new Map<string, number>()

  const open = async (ref: SessionRef): Promise<readonly DrivenTask[]> => {
    const principal = await scheduling.principal('maintainer', ref)
    if (lifecycle.closed || 'failure' in principal) return []
    const snapshot = await maintainer.work.readWork({ principal: principal.ok, ...ref })
    if ('failure' in snapshot) return []
    return kinds.flatMap(kind => kind(ref, snapshot.ok))
  }

  const record = async (ref: SessionRef, fact: ProducerFact): Promise<boolean> => {
    const principal = await scheduling.principal('maintainer', ref)
    if ('failure' in principal) return false
    const received = await maintainer.reconciliation.receive({
      principal: principal.ok,
      ...ref,
      operation: deriveSessionOperation({ kind: 'fact', fact }),
      fact,
    })
    return 'ok' in received
  }

  const round = async (ref: SessionRef): Promise<boolean> => {
    let left = false
    for (const task of await open(ref)) {
      const key = `${sessionKey(ref)}\u0000${task.key}`
      const made = drives.get(key) ?? 0
      if (made >= policy.cascade.maxDrives || lifecycle.closed) continue
      drives.set(key, made + 1)
      const step = await task.step()
      if (step.kind === 'later' || !(await record(ref, step.fact))) {
        left = true
        continue
      }
      drives.delete(key)
      left ||= step.open
    }
    return left
  }

  const run = async (ref: SessionRef, state: { again: boolean }): Promise<void> => {
    for (;;) {
      state.again = false
      const left = await round(ref).catch(() => true)
      if (lifecycle.closed || (!left && !state.again)) return
      if (state.again) continue
      const waited = await scheduling.wait(policy.cascade.intervalMs, lifecycle.signal)
      if (waited !== 'elapsed') return
    }
  }

  return {
    trigger(ref) {
      if (lifecycle.closed) return
      const key = sessionKey(ref)
      const state = running.get(key)
      if (state !== undefined) {
        state.again = true
        return
      }
      const started = { again: false }
      running.set(key, started)
      lifecycle.spawn(() => run(ref, started).finally(() => running.delete(key)))
    },
  }
}
