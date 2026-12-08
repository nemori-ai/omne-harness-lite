import type { TenantId } from '@omne-harness/legal-identity'
import type { UnitPeers } from '@omne-harness/sqlite-provider'
import type { CrossingBetween, CrossingLocal } from '@omne-harness/tool-host-local/cordis'
import {
  TOOL_CALL_TOPIC,
  answerToolCalls,
  crossingTools,
  toolProbing,
  type CallerPorts,
} from '../../call-crossing.ts'
import { locating } from '../../call-location.ts'
import {
  sessionHeldBefore,
  sessionHolderOf,
  tenantOfText as tenantOf,
} from '../../port-crossing.ts'
import { TOOL_RESULT_TOPIC, answerToolResults, crossingReceiver } from '../../result-crossing.ts'

export type ToolCrossingDeps = Readonly<{
  /** The unit port of this process; a process that has none puts nothing between. */
  peers: UnitPeers | undefined
  sessionOf(principal: unknown): string | undefined
  issue(tenant: TenantId, session: string): Promise<unknown>
  place: CallerPorts['where']
}>

/** In a worker of a daemon: calls reach the slot they are placed on, and results the process that holds their session. */
export function toolCrossing(deps: ToolCrossingDeps): (local: CrossingLocal) => CrossingBetween {
  return local => {
    const { peers, sessionOf, issue: principalFor, place: where } = deps
    if (peers === undefined) return {}
    const { self, ask } = peers
    const holderOf = sessionHolderOf(peers)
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
    const located = locating({
      self,
      topic: TOOL_CALL_TOPIC,
      heldBefore: sessionHeldBefore(peers),
      ask,
      ...toolProbing(local.referenceOf),
      placed: where,
    })
    return {
      tools: crossingTools({ self, sessionOf, where: located, ask }, local.tools),
      receiver: (_consumer, registered) =>
        registered === undefined
          ? undefined
          : crossingReceiver(
              { self, sessionOf: pushed => sessionOf(pushed.principal), holderOf, ask },
              registered,
            ),
      close: () => {
        for (const takeAway of answered) takeAway()
      },
    }
  }
}
