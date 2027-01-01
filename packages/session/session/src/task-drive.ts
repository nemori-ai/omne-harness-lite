import {
  deriveSessionOperation,
  type ProducerFact,
  type RecoveryTask,
  type SessionFaces,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { Lifecycle } from './lifecycle.ts'
import type { SchedulingPolicy } from './policy.ts'
import { firstCapped, repeatDelay, sayOwed } from './repeats.ts'
import { sessionKey, type Scheduling, type SessionRef } from './scheduling.ts'

export type TaskDrive = Readonly<{ trigger(ref: SessionRef): void }>

/** What one step on a task came to: nothing to record yet, nothing left to do, or a fact, after which the task may still be open. */
export type TaskStep =
  | Readonly<{ kind: 'done' }>
  | Readonly<{ kind: 'later' }>
  | Readonly<{ kind: 'record'; fact: ProducerFact; open: boolean }>

export const LATER: TaskStep = Object.freeze({ kind: 'later' })
export const DONE: TaskStep = Object.freeze({ kind: 'done' })

export type DrivenTask = Readonly<{ key: string; step(): Promise<TaskStep> }>

/** The tasks of one kind a session has saved, each with the step that drives it once. */
export type TaskKind = (session: SessionRef, snapshot: WorkSnapshot) => readonly DrivenTask[]

const DRIVEN: ReadonlySet<RecoveryTask['kind']> = new Set(['cascade', 'scope-release'])

export const hasDrivenTask = (snapshot: WorkSnapshot): boolean =>
  snapshot.tasks.some(task => DRIVEN.has(task.kind))

type Left = Readonly<{ key: string; delay: number }>

/** One round of a session at a time. A task a round leaves open rests before it is driven again, ever longer until
 *  it records a fact; what triggers meanwhile drives the tasks that came with it, and not the ones at rest. */
export function createTaskDrive<P>(
  input: Readonly<{
    lifecycle: Lifecycle
    policy: SchedulingPolicy
    scheduling: Scheduling<P>
    maintainer: SessionFaces<P>
    kinds: readonly TaskKind[]
  }>,
): TaskDrive {
  const { lifecycle, scheduling, maintainer, kinds } = input
  const repeats = input.policy.cascade
  const running = new Map<string, { again: boolean }>()
  /** Per session, how often each of its open tasks was driven since it last recorded a fact. */
  const drives = new Map<string, Map<string, number>>()
  const resting = new Set<string>()
  const restKey = (ref: SessionRef, key: string): string => `${sessionKey(ref)}\u0000${key}`

  const open = async (ref: SessionRef): Promise<readonly DrivenTask[] | null> => {
    const principal = await scheduling.principal('maintainer', ref)
    if (lifecycle.closed || 'failure' in principal) return null
    const snapshot = await maintainer.work.readWork({ principal: principal.ok, ...ref })
    if ('failure' in snapshot) return null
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

  /** Drives a task once; null when it is done, else how often it was driven without a fact. */
  const driven = async (
    ref: SessionRef,
    task: DrivenTask,
    before: number,
  ): Promise<number | null> => {
    const made = before + 1
    const step = await task.step().catch(() => LATER)
    if (step.kind === 'done') return null
    if (step.kind === 'record' && (await record(ref, step.fact).catch(() => false)))
      return step.open ? 0 : null
    if (firstCapped(repeats, made))
      sayOwed(lifecycle, ref, { step: 'task', run: null, detail: task.key })
    return made
  }

  const round = async (ref: SessionRef): Promise<readonly Left[]> => {
    const tasks = await open(ref)
    if (tasks === null) return []
    const before = drives.get(sessionKey(ref))
    const counts = new Map(tasks.map(task => [task.key, before?.get(task.key) ?? 0] as const))
    drives.set(sessionKey(ref), counts)
    const left: Left[] = []
    for (const task of tasks) {
      if (lifecycle.closed) break
      if (resting.has(restKey(ref, task.key))) continue
      const made = await driven(ref, task, counts.get(task.key) ?? 0)
      if (made === null) counts.delete(task.key)
      else {
        counts.set(task.key, made)
        left.push({ key: task.key, delay: repeatDelay(repeats, made) })
      }
    }
    if (counts.size === 0) drives.delete(sessionKey(ref))
    return left
  }

  const rest = (ref: SessionRef, delay: number, tasks: readonly Left[]): void => {
    const keys = tasks.map(task => restKey(ref, task.key))
    for (const key of keys) resting.add(key)
    lifecycle.spawn(async () => {
      const waited = await scheduling.wait(delay)
      for (const key of keys) resting.delete(key)
      if (waited === 'elapsed') trigger(ref)
    })
  }

  const run = async (ref: SessionRef, state: { again: boolean }): Promise<void> => {
    for (;;) {
      state.again = false
      const left = await round(ref)
      if (lifecycle.closed) return
      if (state.again) continue
      for (const [delay, tasks] of Map.groupBy(left, task => task.delay)) rest(ref, delay, tasks)
      return
    }
  }

  const trigger = (ref: SessionRef): void => {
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
  }

  return { trigger }
}
