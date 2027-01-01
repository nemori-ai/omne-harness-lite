import type { GoalDecisions } from '@omne-harness/goal'
import { tenantCodec } from '@omne-harness/legal-identity'
import type {
  Adoption,
  DurableEvidence,
  ModelCallId,
  ResultVersion,
} from '@omne-harness/model-contract'
import {
  createDecisionCalls,
  decisionCompletion as completionOf,
  decisionConsumer,
  verifyDecisionHandoff as verifyHandoff,
  type DecisionPorts as CallPorts,
} from '@omne-harness/model-decisions'

export const GOAL_DECISIONS_CONSUMER = '@omne-harness/goal-decisions'
const JUDGE = decisionConsumer({
  owner: GOAL_DECISIONS_CONSUMER,
  key: 'goal',
  purpose: 'judge',
  request: 'judge-request',
  revision: '1',
})
export const GOAL_DECISIONS_SOURCE: Adoption = JUDGE.source

export type { DecisionPolicy } from '@omne-harness/model-decisions'
export type DecisionPorts<P> = CallPorts<P> &
  Readonly<{
    /** The principal Model is called as for this caller of goals; undefined: this caller makes no call. */
    principalOf(subject: unknown): P | undefined
  }>

/** The proof that a settled decision was taken into a judging. */
export const decisionCompletion = (call: ModelCallId, result: ResultVersion): DurableEvidence =>
  completionOf(JUDGE, call, result)

export const verifyDecisionHandoff = (
  given: Parameters<typeof verifyHandoff>[1],
): DurableEvidence | null => verifyHandoff(JUDGE, given)

export function createGoalDecisions<P>(ports: DecisionPorts<P>): GoalDecisions {
  const calls = createDecisionCalls(JUDGE, ports)
  return {
    async ask({ caller, session, identity, model, request }) {
      const tenant = tenantCodec.parse(caller.tenant)
      const principal = ports.principalOf(caller.subject)
      if (!tenant.ok || principal === undefined) return null
      const at = { tenant: tenant.value, work: session, position: identity }
      return calls.decide({ ...at, principal, model, ask: request })
    },
  }
}
