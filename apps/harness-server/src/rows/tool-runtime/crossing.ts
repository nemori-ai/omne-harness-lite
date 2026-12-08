import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import type { UnitPeers } from '@omne-harness/sqlite-provider'
import type { CrossingBetween, CrossingLocal } from '@omne-harness/tool-host-local/cordis'
import {
  TOOL_CALL_TOPIC,
  answerToolCalls,
  crossingTools,
  type CallerPorts,
  type HolderOf,
} from '../../call-crossing.ts'
import { TOOL_RESULT_TOPIC, answerToolResults, crossingReceiver } from '../../result-crossing.ts'

export type ToolCrossingDeps = Readonly<{
  /** The unit port of this process; a process that has none puts nothing between. */
  peers: UnitPeers | undefined
  sessionOf(principal: unknown): string | undefined
  issue(tenant: TenantId, session: string): Promise<unknown>
  place: CallerPorts['where']
}>

const tenantOf = (text: string): TenantId | undefined => {
  const parsed = tenantCodec.parse(text)
  return parsed.ok ? parsed.value : undefined
}

/** In a worker of a daemon: calls reach the slot they are placed on, and results the process that holds their session. */
export function toolCrossing(deps: ToolCrossingDeps): (local: CrossingLocal) => CrossingBetween {
  return local => {
    const { peers, sessionOf, issue: principalFor, place: where } = deps
    if (peers === undefined) return {}
    const { self, ask } = peers
    const holderOf: HolderOf = (tenant, session) =>
      peers.holderOf({
        scope: { kind: 'tenant', tenant },
        transactionDomain: sessionDomainOf(tenant, session),
      })
    const answered = [
      peers.answer(
        TOOL_CALL_TOPIC,
        answerToolCalls({ tenantOf, holderOf, principalFor }, local.tools),
      ),
      peers.answer(
        TOOL_RESULT_TOPIC,
        answerToolResults({ self, tenantOf, holderOf, principalFor }, local.receiverOf),
      ),
    ]
    return {
      tools: crossingTools({ self, sessionOf, where, ask }, local.tools),
      receiver: (_consumer, registered) =>
        registered === undefined
          ? undefined
          : crossingReceiver({ self, sessionOf, holderOf, ask }, registered),
      close: () => {
        for (const takeAway of answered) takeAway()
      },
    }
  }
}
