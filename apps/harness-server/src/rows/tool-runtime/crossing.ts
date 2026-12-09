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
import type { OwnStanding, SlotStandings } from '../../slot-standing.ts'

export const TOOL_STANDING_TOPIC = 'tool.standing'
const ON_THIS_MACHINE: Pick<OwnStanding, 'resources' | 'executions'> = {
  resources: [],
  executions: ['pure', 'pty', 'host-files'],
}

export type ToolCrossingDeps = Readonly<{
  standings: SlotStandings
  /** The unit port of this process; a process that has none puts nothing between. */
  peers: UnitPeers | undefined
  sessionOf(principal: unknown): string | undefined
  issue(tenant: TenantId, session: string): Promise<unknown>
  place: CallerPorts['where']
}>

/** In a worker of a daemon: calls reach the slot they are placed on, and results the process that holds their session. */
export function toolCrossing(deps: ToolCrossingDeps): (local: CrossingLocal) => CrossingBetween {
  return local => {
    const { peers, sessionOf, issue: principalFor, place: where, standings } = deps
    if (peers === undefined) return {}
    const { self, ask } = peers
    const holderOf = sessionHolderOf(peers)
    const handed = { here: 0, elsewhere: 0, unnamed: 0 }
    const answered = [
      standings.tells(self, () => {
        const queue = local.standing()
        return queue === undefined ? undefined : { ...queue, ...ON_THIS_MACHINE }
      }),
      peers.answer(TOOL_STANDING_TOPIC, () =>
        Promise.resolve({
          own: standings.own() ?? null,
          others: standings.others(),
          placing: standings.placing(),
          handed: { ...handed },
        }),
      ),
      peers.answer(
        TOOL_CALL_TOPIC,
        answerToolCalls({ tenantOf, holderOf, principalFor }, local.tools),
      ),
      peers.answer(
        TOOL_RESULT_TOPIC,
        answerToolResults({ self, tenantOf, holderOf, principalFor }, local.receiverOf),
      ),
    ]
    const before = sessionHeldBefore(peers)
    const located = locating({
      self,
      topic: TOOL_CALL_TOPIC,
      heldBefore: async (tenant, session) => {
        const held = await before(tenant, session)
        if (held === undefined || !standings.placing()) return held
        return [...new Set([...held, ...standings.others().map(each => each.slot)])]
      },
      ask,
      ...toolProbing(local.referenceOf),
      placed: where,
    })
    const intended: CallerPorts['where'] = asked => {
      if (asked.op !== 'invoke') return located(asked)
      const slot = asked.input['slot']
      const named = typeof slot === 'string' && slot !== ''
      handed[!named ? 'unnamed' : slot === self ? 'here' : 'elsewhere'] += 1
      if (!named) return located(asked)
      return Promise.resolve(slot === self ? undefined : slot)
    }
    return {
      tools: {
        ...crossingTools({ self, sessionOf, where: intended, ask }, local.tools),
        placing: async input => {
          if (!standings.mayLeave()) return self
          const said = standings.declared(input.request.availability?.name)
          const needs = said ?? (await local.placementOf(input).catch(() => undefined))
          return standings.place(needs) ?? self
        },
      },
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
