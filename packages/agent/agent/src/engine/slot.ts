import type {
  AgentExecutionId,
  AgentInstanceId,
  AgentObservation,
  AgentOperationId,
  AgentState,
  Authority,
  DurableEvidence,
  Failure,
  LoopStandingObservation,
  LoopStood,
  QuiesceResult,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { canonical } from '../canonical.ts'
import { agentEvidence } from '../identities.ts'
import type { HandoverAnswer, HandoverAsked, HandoverBy } from './handover.ts'

export type SlotDrive = Readonly<{
  authority: Authority
  ending: boolean
  decider: Readonly<{ standing(): LoopStood | null }>
  run(signal: AbortSignal): Promise<Failure | null>
  handExecutionOver(asked: HandoverAsked, by: HandoverBy): Promise<HandoverAnswer>
}>

/** One admission: the execution, the operation that asks for it, and what an invoke asks (null for a resume). */
export type Admitted = Readonly<{
  execution: AgentExecutionId
  operation: AgentOperationId
  asked: string | null
}>

export type Attempt<D, O> =
  | Readonly<{ kind: 'driven'; drive: D }>
  | Readonly<{ kind: 'unknown'; opening: O; failure: Failure }>
  | Readonly<{ kind: 'not-taken'; failure: Failure }>

/** What answers an admission before anything is asked of the Journal (Agent SPEC 149, 162, 183). */
export type Row<O> =
  | Readonly<{ kind: 'recognised' }>
  | Readonly<{ kind: 'join'; outcome: Promise<Outcome<null, Failure>> }>
  | Readonly<{ kind: 'retry'; opening: O }>
  /** This execution is driven here under another take-up: the Journal says whether this operation opened it. */
  | Readonly<{ kind: 'recall' }>
  | Readonly<{ kind: 'admit' }>
  | Readonly<{ kind: 'refused'; failure: Failure }>

type Occupied<D> = {
  readonly kind: 'occupied'
  readonly execution: AgentExecutionId
  readonly drive: D
  readonly stop: AbortController
  readonly left: Promise<void>
  exited: boolean
}

type Held<D, O> =
  | Readonly<{ kind: 'free' }>
  | Readonly<Admitted & { kind: 'admitting'; outcome: Promise<Outcome<null, Failure>> }>
  | Readonly<Admitted & { kind: 'reserved'; opening: O }>
  | Occupied<D>

type Draining = {
  readonly operation: AgentOperationId
  readonly reason: DurableEvidence
  readonly reasonText: string
  step: Promise<Outcome<QuiesceResult, Failure>> | null
  result: QuiesceResult | null
}

const FREE = { kind: 'free' } as const

export const drainingRefusal = (operation: 'invoke' | 'resume'): Failure => ({
  kind: 'unavailable',
  owner: 'loop-engine',
  diagnostic: `the runtime is draining after quiesce; a new ${operation} is not accepted`,
})

// The one execution slot of a runtime (Agent SPEC「受理、恢复与接管」; model `verification/reservation`).
export class RuntimeSlot<D extends SlotDrive, O> {
  private held: Held<D, O> = FREE
  private accepted: Admitted | null = null
  private draining: Draining | null = null
  private checking = 0
  private readonly watchers = new Set<() => void>()
  private readonly instance: AgentInstanceId
  private readonly stopped: (execution: AgentExecutionId, drive: D, failure: Failure | null) => void

  constructor(
    instance: AgentInstanceId,
    stopped: (execution: AgentExecutionId, drive: D, failure: Failure | null) => void,
  ) {
    this.instance = instance
    this.stopped = stopped
  }

  state(): AgentState {
    const { held, instance } = this
    if (held.kind === 'free') return { kind: 'idle', instance }
    if (held.kind !== 'occupied') return { kind: 'reserved', instance }
    const { execution, executionAttachment } = held.drive.authority
    return { kind: 'occupied', instance, execution, executionAttachment }
  }

  async *observe(signal: AbortSignal): AsyncGenerator<AgentObservation, void, undefined> {
    let shown: string | null = null
    while (!signal.aborted && !this.retired()) {
      const state = this.state()
      const now = canonical(state)
      if (now === shown) await this.changed(signal)
      else {
        shown = now
        yield { kind: 'state', value: state }
      }
    }
    yield { kind: 'ended', reason: this.retired() ? 'retired' : 'closed' }
  }

  async *standings(
    execution: AgentExecutionId,
    signal: AbortSignal,
  ): AsyncGenerator<LoopStandingObservation, void, undefined> {
    let shown: string | null = null
    while (!signal.aborted && !this.retired()) {
      const stood = this.driveOf(execution)?.decider.standing() ?? null
      const now = stood === null ? 'absent' : canonical([stood.root, stood.detached, stood.exits])
      if (now === shown) await this.changed(signal)
      else {
        shown = now
        yield stood === null ? { kind: 'absent' } : { kind: 'standing', value: stood }
      }
    }
    yield { kind: 'ended', reason: this.retired() ? 'retired' : 'closed' }
  }

  driveOf(execution: AgentExecutionId): D | undefined {
    const { held } = this
    return held.kind === 'occupied' && held.execution === execution ? held.drive : undefined
  }

  row(admitted: Admitted): Row<O> {
    const { held } = this
    const { execution, operation, asked } = admitted
    const conflict = { kind: 'refused', failure: { kind: 'conflict', operation } } as const
    const ours = held.kind !== 'free' && held.execution === execution
    if (this.accepted?.execution === execution && this.accepted.operation === operation) {
      if (this.accepted.asked === asked) return { kind: 'recognised' }
      if (ours) return conflict
    }
    if (ours && held.kind !== 'occupied' && held.operation === operation) {
      if (held.asked !== asked) return conflict
      return held.kind === 'admitting'
        ? { kind: 'join', outcome: held.outcome }
        : { kind: 'retry', opening: held.opening }
    }
    if (ours && held.kind === 'occupied' && this.accepted?.execution !== execution)
      return { kind: 'recall' }
    if (this.drains()) return { kind: 'refused', failure: drainingRefusal('invoke') }
    if (held.kind !== 'free') return { kind: 'refused', failure: { kind: 'busy' } }
    return { kind: 'admit' }
  }

  /** The Journal recognised the operation of an execution driven here: it is known from now on, and the slot stays as it is. */
  recalled(admitted: Admitted): void {
    this.accepted = admitted
  }

  async admit(
    admitted: Admitted,
    attempt: () => Promise<Attempt<D, O>>,
  ): Promise<Outcome<null, Failure>> {
    const before = this.held
    const outcome = Promise.withResolvers<Outcome<null, Failure>>()
    this.hold({ ...admitted, kind: 'admitting', outcome: outcome.promise })
    try {
      const landed = this.landed(admitted, await attempt())
      outcome.resolve(landed)
      return landed
    } catch (error) {
      this.hold(before.kind === 'occupied' && before.exited ? FREE : before)
      outcome.resolve(
        fail({ kind: 'unavailable', owner: 'loop-engine', diagnostic: String(error) }),
      )
      throw error
    }
  }

  async resume(
    execution: AgentExecutionId,
    operation: AgentOperationId,
    attempt: () => Promise<Attempt<D, O>>,
  ): Promise<Outcome<null, Failure>> {
    if (this.drains()) return fail(drainingRefusal('resume'))
    const { held } = this
    // Session resumes only what it took back: a drive still here holds an attachment no longer in force.
    if (held.kind === 'occupied' && held.execution === execution) held.stop.abort()
    else if (held.kind !== 'free') return fail({ kind: 'busy' })
    return this.admit({ execution, operation, asked: null }, attempt)
  }

  close(execution: AgentExecutionId, drive: D): Outcome<null, Failure> {
    if (this.drains()) return fail(drainingRefusal('resume'))
    const { held } = this
    if (held.kind === 'occupied' && held.execution === execution) return succeed(null)
    if (held.kind !== 'free') return fail({ kind: 'busy' })
    this.start(execution, drive)
    return succeed(null)
  }

  handOver(execution: AgentExecutionId, asked: HandoverAsked): Promise<HandoverAnswer> {
    const drive = this.driveOf(execution)
    return drive === undefined
      ? Promise.resolve(fail({ kind: 'stale-advance' }))
      : drive.handExecutionOver(asked, 'reload')
  }

  /** A quiesce drains from its access check on; the same operation is answered as before, another reason conflicts. Drained, it withdraws the registration first: a withdrawal that fails is answered and the next quiesce tries again. */
  async quiesce(
    check: () => Promise<Outcome<unknown, Failure>>,
    operation: AgentOperationId,
    reason: DurableEvidence,
    withdraw: () => Promise<Outcome<null, Failure>>,
  ): Promise<Outcome<QuiesceResult, Failure>> {
    this.checking += 1
    let passed: Outcome<unknown, Failure>
    try {
      passed = await check()
    } finally {
      this.checking -= 1
    }
    if ('failure' in passed) return passed
    const reasonText = canonical(reason)
    const draining = (this.draining ??= { operation, reason, reasonText, step: null, result: null })
    if (draining.operation === operation && draining.reasonText !== reasonText)
      return fail({ kind: 'conflict', operation })
    if (draining.result !== null) return succeed(draining.result)
    if (draining.step === null) {
      const step = this.drain(draining, withdraw)
      draining.step = step
      const clear = () => {
        if (draining.step === step) draining.step = null
      }
      void step.then(clear, clear)
    }
    return draining.step
  }

  private retired(): boolean {
    return this.draining !== null && this.draining.result !== null
  }

  private hold(next: Held<D, O>): void {
    this.held = next
    this.wake()
  }

  wake(): void {
    for (const watcher of this.watchers) watcher()
  }

  private changed(signal: AbortSignal): Promise<void> {
    return new Promise(resolve => {
      const done = () => {
        this.watchers.delete(done)
        signal.removeEventListener('abort', done)
        resolve()
      }
      this.watchers.add(done)
      signal.addEventListener('abort', done, { once: true })
    })
  }

  private drains(): boolean {
    return this.draining !== null || this.checking > 0
  }

  private async drain(
    draining: Draining,
    withdraw: () => Promise<Outcome<null, Failure>>,
  ): Promise<Outcome<QuiesceResult, Failure>> {
    while (this.held.kind === 'admitting') await this.held.outcome
    const { held } = this
    if (held.kind === 'occupied') {
      const { operation, reason } = draining
      const answer = await held.drive.handExecutionOver({ operation, reason }, 'quiesce')
      if ('ok' in answer || held.drive.ending || this.held === held) {
        if ('ok' in answer || held.drive.ending) await held.left
      }
    }
    const after = this.held
    const remaining = after.kind === 'free' ? [] : [after.execution]
    const kind = remaining.length === 0 ? 'drained' : 'unresolved'
    const evidence = agentEvidence(`quiesce/${this.instance}/${draining.operation}`, {
      kind,
      remaining,
      reason: draining.reason,
    })
    const result = { kind, remaining, evidence } as const
    if (kind === 'drained') {
      const withdrawn = await withdraw()
      if ('failure' in withdrawn) return withdrawn
      draining.result = result
      this.wake()
    }
    return succeed(result)
  }

  private landed(admitted: Admitted, attempt: Attempt<D, O>): Outcome<null, Failure> {
    switch (attempt.kind) {
      case 'unknown':
        this.hold({ ...admitted, kind: 'reserved', opening: attempt.opening })
        return fail(attempt.failure)
      case 'not-taken':
        this.hold(FREE)
        return fail(attempt.failure)
      case 'driven':
        if (admitted.asked !== null) this.accepted = admitted
        // An attachment recognised under another instance is not driven here (Agent SPEC 109).
        if (attempt.drive.authority.instance !== this.instance) {
          this.hold(FREE)
          return succeed(null)
        }
        this.start(admitted.execution, attempt.drive)
        return succeed(null)
    }
  }

  private start(execution: AgentExecutionId, drive: D): void {
    const stop = new AbortController()
    const left = Promise.withResolvers<void>()
    const held: Occupied<D> = {
      kind: 'occupied',
      execution,
      drive,
      stop,
      left: left.promise,
      exited: false,
    }
    this.hold(held)
    const leave = (failure: Failure | null) => {
      held.exited = true
      if (this.held === held) this.hold(FREE)
      left.resolve()
      this.stopped(execution, drive, failure)
    }
    void drive
      .run(stop.signal)
      .then(leave, (error: unknown) =>
        leave({ kind: 'unavailable', owner: 'loop-engine', diagnostic: String(error) }),
      )
  }
}
