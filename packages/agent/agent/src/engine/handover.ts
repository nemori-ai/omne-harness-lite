import type { AgentOperationId, DurableEvidence, Failure } from '@omne-harness/agent-contract'
import { fail, type Outcome } from '@omne-harness/operation-result'

export type HandoverAsked = Readonly<{ operation: AgentOperationId; reason: DurableEvidence }>
export type HandoverAnswer = Outcome<DurableEvidence, Failure>
/** Who asks for the execution: a reload through the recovery entry, or the quiesce of the runtime. */
export type HandoverBy = 'reload' | 'quiesce'

export type HandoverPending = HandoverAsked & Readonly<{ by: HandoverBy }>

type Held = HandoverPending & Readonly<{ waiters: ((answer: HandoverAnswer) => void)[] }>

/** The requests to hand the execution over, held by its drive until the step under way has landed: a reload's and a
 * quiesce's each have a place; on one place the same operation joins and another one is busy. */
export class Handover {
  private readonly held: Record<HandoverBy, Held | null> = { reload: null, quiesce: null }
  private closedAnswer: HandoverAnswer | null = null

  static tookBack(answer: HandoverAnswer): boolean {
    return 'failure' in answer && answer.failure.kind === 'stale-advance'
  }

  ask(by: HandoverBy, asked: HandoverAsked, wake: () => void): Promise<HandoverAnswer> {
    if (this.closedAnswer !== null) return Promise.resolve(this.closedAnswer)
    const held = this.held[by]
    if (held !== null && held.operation !== asked.operation)
      return Promise.resolve(fail({ kind: 'busy' }))
    return new Promise(settle => {
      if (held !== null) held.waiters.push(settle)
      else {
        this.held[by] = { ...asked, by, waiters: [settle] }
        wake()
      }
    })
  }

  /** The request the drive hands over with: a reload's first, then a quiesce's. */
  get pending(): HandoverPending | null {
    return this.held.reload ?? this.held.quiesce
  }

  /** Answers the request tried. Once the execution is handed over, a quiesce has what it waits for, and a reload not
   * tried is told the drive no longer advances the execution. */
  answer(tried: HandoverPending, answer: HandoverAnswer): void {
    for (const by of ['reload', 'quiesce'] as const) {
      const held = this.held[by]
      if (held === tried || (by === 'quiesce' && 'ok' in answer)) this.settle(by, answer)
      else if ('ok' in answer) this.settle(by, fail({ kind: 'stale-advance' }))
    }
  }

  close(answer: HandoverAnswer): void {
    this.closedAnswer ??= answer
    this.settle('reload', answer)
    this.settle('quiesce', answer)
  }

  private settle(by: HandoverBy, answer: HandoverAnswer): void {
    const held = this.held[by]
    this.held[by] = null
    for (const settle of held?.waiters ?? []) settle(answer)
  }
}
