import type { TenantId } from '@omne-harness/legal-identity'
import {
  deriveSessionOperation,
  lineOf,
  type CarriedState,
  type Delivery,
  type DurableEvidence,
  type HandoffBaton,
  type InputId,
  type ProducerFact,
  type RecoveryTask,
  type RoutedInput,
  type SessionFaces,
  type SessionFailure,
  type SessionId,
  type SessionOperationId,
  type UndeliveredInput,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  BEGUN,
  afterHandoffStep,
  handoffWait,
  nextHandoffStep,
  type HandoffProgress,
  type HandoffStep,
  type HandoffStepEnd,
} from './handoff-steps.ts'
import type { Lifecycle } from './lifecycle.ts'
import type { SchedulingPolicy } from './policy.ts'
import { sessionKey, type Scheduling, type SessionRef } from './scheduling.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

export type CreationAnswer =
  | Readonly<{ kind: 'done' }>
  | Readonly<{ kind: 'later'; diagnostic: string }>

/** Where a successor is created and its inputs taken in, under the identities a task fixes: the assembly knows how. `rests`: it is there and starts nothing by itself. */
export type ContinuityHandoffPort = Readonly<{
  create(
    input: Readonly<{
      tenant: TenantId
      origin: WorkSnapshot
      successor: SessionId
      operation: SessionOperationId
      baton: HandoffBaton
      carried: CarriedState
      rests: boolean
      basis: DurableEvidence
    }>,
  ): Promise<CreationAnswer>
  forward(
    input: Readonly<{ tenant: TenantId; successor: SessionId; value: Ordinary; rests: boolean }>,
  ): Promise<Delivery>
}>

export type ContinuityHandoffDrive = Readonly<{
  trigger(ref: SessionRef): void
  runEnded(ref: SessionRef): void
}>

type Task = Extract<RecoveryTask, { kind: 'continuity-handoff' }>
type Fact = Extract<ProducerFact, { kind: 'continuity-handoff' }>
type Running = { again: boolean; waiting: AbortController | null }
type Later = Readonly<{ kind: 'later'; diagnostic: string }>
type Held = Readonly<{ snapshot: WorkSnapshot; task: Task }>
type End = Exclude<HandoffStepEnd, { kind: 'later' }> | Later

const DONE = Object.freeze({ kind: 'done' })
const later = (diagnostic: string): Later => ({ kind: 'later', diagnostic })
const toldOf = (failure: SessionFailure): string =>
  'diagnostic' in failure ? failure.diagnostic : failure.kind

// An input the log cannot give back now, or for good: its words are damaged, or it has none of them.
const UNREADABLE: ReadonlySet<SessionFailure['kind']> = new Set(['invalid', 'not-found', 'denied'])

const isSuccessor = ({ relation, line }: WorkSnapshot, origin: WorkSnapshot): boolean =>
  relation?.kind === 'handoff' && relation.origin === origin.session && line === lineOf(origin)

type Deps<P> = Readonly<{
  lifecycle: Lifecycle
  policy: SchedulingPolicy
  scheduling: Scheduling<P>
  maintainer: SessionFaces<P>
  port?: ContinuityHandoffPort | undefined
}>

function handoffStepsOf<P>({ scheduling, maintainer }: Pick<Deps<P>, 'scheduling' | 'maintainer'>) {
  const accessOf = async (ref: SessionRef) => {
    const principal = await scheduling.principal('maintainer', ref)
    return 'failure' in principal ? principal : { ok: { principal: principal.ok, ...ref } }
  }

  const open = async (ref: SessionRef): Promise<Held | null | Later> => {
    const access = await accessOf(ref)
    if ('failure' in access) return later(toldOf(access.failure))
    const read = await maintainer.work.readWork({ ...access.ok, opensAtRest: true })
    if ('failure' in read) return later(toldOf(read.failure))
    const task = read.ok.tasks.find((item): item is Task => item.kind === 'continuity-handoff')
    return task === undefined ? null : { snapshot: read.ok, task }
  }

  const successorOf = async ({ snapshot, task }: Held): Promise<WorkSnapshot | null> => {
    const access = await accessOf({ tenant: snapshot.tenant, session: task.successor })
    if ('failure' in access) return null
    const read = await maintainer.work.readWork({ ...access.ok, opensAtRest: true })
    return 'ok' in read && isSuccessor(read.ok, snapshot) ? read.ok : null
  }

  const create = async (held: Held, bound: ContinuityHandoffPort): Promise<End> => {
    const { snapshot, task } = held
    const answer = await bound.create({
      tenant: snapshot.tenant,
      origin: snapshot,
      successor: task.successor,
      operation: task.createOperation,
      baton: task.baton,
      carried: task.carried ?? {},
      rests: task.outcome === 'cancelled' || snapshot.lifecycle === 'archived',
      basis: task.basis,
    })
    // A creation that was committed and is made again may read an origin that changed since: the one there counts.
    return answer.kind === 'done' || (await successorOf(held)) !== null ? DONE : answer
  }

  const forward = async (
    { snapshot, task }: Held,
    id: InputId,
    bound: ContinuityHandoffPort,
  ): Promise<End> => {
    const { tenant, session, lifecycle: standing } = snapshot
    const access = await accessOf({ tenant, session })
    if ('failure' in access) return later(toldOf(access.failure))
    const value = await maintainer.work.readInput({ ...access.ok, input: id })
    if ('failure' in value)
      return UNREADABLE.has(value.failure.kind)
        ? { kind: 'undelivered', reason: 'unreadable' }
        : later(toldOf(value.failure))
    const rests = standing === 'archived'
    const sent = await bound.forward({ tenant, successor: task.successor, value: value.ok, rests })
    if (sent.kind === 'refused') return { kind: 'undelivered', reason: sent.reason }
    if (sent.kind === 'unknown') return later('whether the input arrived is not known')
    return sent.kind === 'later' ? sent : DONE
  }

  /** The successor is read back: only one of this origin counts, and only then is the task settled. */
  const settle = async (held: Held, undelivered: readonly UndeliveredInput[]): Promise<End> => {
    const { snapshot, task } = held
    const successor = await successorOf(held)
    if (successor === null) return later('the successor cannot be read back')
    const access = await accessOf({ tenant: snapshot.tenant, session: snapshot.session })
    if ('failure' in access) return later(toldOf(access.failure))
    const fact: Fact = {
      kind: 'continuity-handoff',
      successor: task.successor,
      createOperation: task.createOperation,
      source: successor.source,
      ...(undelivered.length === 0 ? {} : { undelivered }),
    }
    const operation = deriveSessionOperation({ kind: 'fact', fact })
    const received = await maintainer.reconciliation.receive({ ...access.ok, operation, fact })
    return 'failure' in received ? later(toldOf(received.failure)) : DONE
  }

  const make = async (
    held: Held,
    step: Exclude<HandoffStep, { do: 'wait-for-end' }>,
    bound: ContinuityHandoffPort,
  ): Promise<End> => {
    try {
      if (step.do === 'create') return await create(held, bound)
      if (step.do === 'forward') return await forward(held, step.input, bound)
      return await settle(held, step.undelivered)
    } catch (error) {
      return later(error instanceof Error ? error.message : 'the step threw')
    }
  }

  return { open, make }
}

/** Drives the handoff a session saved, until it is settled: once the Run that handed off ended, the successor is created and the inputs are forwarded. */
export function createContinuityHandoffDrive<P>(deps: Deps<P>): ContinuityHandoffDrive {
  const { lifecycle, policy, scheduling, port } = deps
  const { initialMs, maxMs } = policy.continuityHandoff
  const { open, make } = handoffStepsOf(deps)
  const running = new Map<string, Running>()

  const waits = async (state: Running, milliseconds: number): Promise<boolean> => {
    if (state.again) return true
    state.waiting = new AbortController()
    const waited = await scheduling.wait(milliseconds, state.waiting.signal)
    state.waiting = null
    return waited === 'elapsed' || state.again
  }

  const report = (ref: SessionRef, detail: string): void =>
    lifecycle.diagnose({
      owner: 'handoff',
      step: 'hand-on',
      ...ref,
      run: null,
      reason: 'waits',
      detail,
    })

  const run = async (
    ref: SessionRef,
    state: Running,
    bound: ContinuityHandoffPort,
  ): Promise<void> => {
    let progress: HandoffProgress = BEGUN
    while (!lifecycle.closed) {
      state.again = false
      const held = await open(ref)
      if (held === null) return
      const step = 'kind' in held ? null : nextHandoffStep(held.task, progress)
      if (step?.do === 'wait-for-end') {
        if (!(await waits(state, maxMs))) return
        continue
      }
      const end = 'kind' in held ? held : await make(held, step!, bound)
      progress = afterHandoffStep(progress, step ?? { do: 'create' }, end)
      if (end.kind !== 'later') {
        if (step?.do === 'settle') return
        continue
      }
      const wait = handoffWait(progress.tries, { initialMs, maxMs })
      if (wait === maxMs) report(ref, end.diagnostic)
      if (!(await waits(state, wait))) return
    }
  }

  const goOn = (state: Running): void => {
    state.again = true
    state.waiting?.abort()
  }

  return {
    trigger(ref) {
      if (port === undefined || lifecycle.closed) return
      const key = sessionKey(ref)
      const state = running.get(key)
      if (state !== undefined) return goOn(state)
      const started: Running = { again: false, waiting: null }
      running.set(key, started)
      void lifecycle.track(run(ref, started, port).finally(() => running.delete(key)))
    },
    runEnded(ref) {
      const state = running.get(sessionKey(ref))
      if (state !== undefined) goOn(state)
    },
  }
}
