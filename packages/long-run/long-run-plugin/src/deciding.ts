import type { LongRunHolding } from '@omne-harness/long-run'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { DurableEvidence } from '@omne-harness/model-contract'
import {
  createDecisionCalls,
  decisionConsumer,
  verifyDecisionHandoff,
  type DecisionPorts,
} from '@omne-harness/model-decisions'

export const HOLDING_CONSUMER = '@omne-harness/long-run-plugin'
const HOLDING = decisionConsumer({
  owner: HOLDING_CONSUMER,
  key: 'longrun',
  purpose: 'holding',
  request: 'holding-request',
  revision: '1',
})

export const verifyHoldingHandoff = (
  given: Parameters<typeof verifyDecisionHandoff>[1],
): DurableEvidence | null => verifyDecisionHandoff(HOLDING, given)

type Ports<P> = DecisionPorts<P> &
  Readonly<{
    /** As whom Model is called for the work of this session. */
    principalOf(tenant: TenantId, session: string): Promise<P | undefined>
  }>

export function createHoldingDecisions<P>(
  model: string,
  ports: Ports<P>,
): Pick<LongRunHolding, 'ask'> {
  const calls = createDecisionCalls(HOLDING, ports)
  return {
    async ask(caller, { session, identity, request }) {
      const tenant = tenantCodec.parse(caller.tenant)
      if (!tenant.ok) return null
      const principal = await ports.principalOf(tenant.value, session)
      if (principal === undefined) return null
      const at = { tenant: tenant.value, work: session, position: identity }
      return calls.decide({ ...at, principal, model, ask: request })
    },
  }
}
