import type { AgentOperationId, DurableEvidence, Failure } from '@omne-harness/agent-contract'
import { fail, type Outcome } from '@omne-harness/operation-result'

export type HandoverAsked = Readonly<{ operation: AgentOperationId; reason: DurableEvidence }>
export type HandoverAnswer = Outcome<DurableEvidence, Failure>

/** A request to hand the execution over, held by its drive until the step under way has landed: the same request joins, another one is busy. */
export class Handover {
  private held: (HandoverAsked & { waiters: ((answer: HandoverAnswer) => void)[] }) | null = null

  ask(asked: HandoverAsked, wake: () => void): Promise<HandoverAnswer> {
    const held = this.held
    if (held !== null && held.operation !== asked.operation)
      return Promise.resolve(fail({ kind: 'busy' }))
    return new Promise(settle => {
      if (held !== null) held.waiters.push(settle)
      else {
        this.held = { ...asked, waiters: [settle] }
        wake()
      }
    })
  }

  get pending(): HandoverAsked | null {
    return this.held
  }

  answer(answer: HandoverAnswer): void {
    const held = this.held
    this.held = null
    for (const settle of held?.waiters ?? []) settle(answer)
  }
}
