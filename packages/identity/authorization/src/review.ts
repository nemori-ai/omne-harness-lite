import type { DurableEvidence } from '@omne-harness/exchange-refs'
import type { TenantId } from '@omne-harness/legal-identity'
import type { GateRef } from './grant.ts'

/** What came of having the action looked at first. `said` is written by a program, never by the model that looked. */
export type ReviewFact =
  | Readonly<{ kind: 'pass' | 'hold' | 'to-person'; record: DurableEvidence; said: string }>
  | Readonly<{ kind: 'not-reviewed'; why: string; said: string }>
  /** The deployment brings nobody who looks: the person is asked as if there were no such thing. */
  | Readonly<{ kind: 'no-reviewer' }>

/** An action that a person would have to decide. Every word of it is the agent's, and none is its reason. */
export type ReviewSubject = Readonly<{
  tenant: TenantId
  session: string
  /** This raising of it and no other: the same action raised again is another. */
  raising: string
  gate: GateRef
  title: string
  tool: string
  command: string | null
  /** As they take effect, in JSON, without the one that only chooses the gate. */
  arguments: string
  /** Where it lands, as the gate tells its targets apart. */
  target: string | null
  where: 'sandbox' | 'host' | 'service'
  /** What runs now and wants to connect to the target, where that is what is asked about. */
  running?: string
  /** What who made the tool said of this: it cannot be taken back, or is a great loss. */
  declared?: 'lasting' | 'grave'
}>

export type ReviewAnswer =
  | Readonly<{ kind: 'reviewing'; settled: Promise<void> }>
  | Readonly<{ kind: 'settled'; fact: Exclude<ReviewFact, { kind: 'no-reviewer' }> }>

/** Looks at an action before a person is asked. Asked again about the same raising it answers the same. */
export interface ActionReviewer {
  review(subject: ReviewSubject): Promise<ReviewAnswer>
}
