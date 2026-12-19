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
  /** Absent until the records row laid its ground: until then a call stays in this process. */
  peers: UnitPeers | undefined
  sessionOf(principal: unknown): string | undefined
  issue(tenant: TenantId, session: string): Promise<unknown>
}>

type Handed = { here: number; elsewhere: number; unnamed: number }
type Where = CallerPorts['where']

function tellsStanding(
  { standings }: ToolCrossingDeps,
  peers: UnitPeers,
  local: CrossingLocal,
  handed: Handed,
): readonly (() => void)[] {
  return [
    standings.tells(peers.self, () => {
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
  ]
}

function foundAmong(standings: SlotStandings, peers: UnitPeers, local: CrossingLocal): Where {
  const before = sessionHeldBefore(peers)
  return locating({
    self: peers.self,
    topic: TOOL_CALL_TOPIC,
    heldBefore: async (tenant, session) => {
      const held = await before(tenant, session)
      if (held === undefined || !standings.placing()) return held
      return [...new Set([...held, ...standings.others().map(each => each.slot)])]
    },
    ask: peers.ask,
    ...toolProbing(local.referenceOf),
    placed: () => Promise.resolve(undefined),
  })
}

const asIntended =
  (self: string, found: Where, handed: Handed): Where =>
  asked => {
    if (asked.op !== 'invoke') return found(asked)
    const slot = asked.input['slot']
    if (typeof slot !== 'string' || slot === '') {
      handed.unnamed += 1
      return found(asked)
    }
    handed[slot === self ? 'here' : 'elsewhere'] += 1
    return Promise.resolve(slot)
  }

const placingBy =
  (self: string, standings: SlotStandings, local: CrossingLocal) =>
  async (input: Parameters<CrossingLocal['placementOf']>[0]): Promise<string> => {
    if (!standings.mayLeave()) return self
    const said = standings.declared(input.request.availability?.name)
    const needs = said ?? (await local.placementOf(input).catch(() => undefined))
    return standings.place(needs) ?? self
  }

/** In a worker of a daemon: calls reach the slot their intent names, and results the process that holds their session. */
export function toolCrossing(deps: ToolCrossingDeps): (local: CrossingLocal) => CrossingBetween {
  return local => {
    const { peers, sessionOf, issue: principalFor, standings } = deps
    if (peers === undefined) return {}
    const { self, ask } = peers
    const holderOf = sessionHolderOf(peers)
    const handed: Handed = { here: 0, elsewhere: 0, unnamed: 0 }
    const answered = [
      ...tellsStanding(deps, peers, local, handed),
      peers.answer(
        TOOL_CALL_TOPIC,
        answerToolCalls({ tenantOf, holderOf, principalFor }, local.tools),
      ),
      peers.answer(
        TOOL_RESULT_TOPIC,
        answerToolResults({ self, tenantOf, holderOf, principalFor }, local.receiverOf),
      ),
    ]
    const where = asIntended(self, foundAmong(standings, peers, local), handed)
    return {
      tools: {
        ...crossingTools({ self, sessionOf, where, ask }, local.tools),
        placing: placingBy(self, standings, local),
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
