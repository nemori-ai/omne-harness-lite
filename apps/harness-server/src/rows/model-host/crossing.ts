import type { TenantId } from '@omne-harness/legal-identity'
import type {
  ModelCrossingBetween,
  ModelCrossingLocal,
} from '@omne-harness/model-host-local/cordis'
import type { UnitPeers } from '@omne-harness/sqlite-provider'
import {
  MODEL_CALL_TOPIC,
  MODEL_RESULT_TOPIC,
  answerModelCalls,
  answerModelResults,
  crossingModelCalls,
  crossingModelReceiver,
  modelProbing,
} from '../../model-crossing.ts'
import { locating } from '../../call-location.ts'
import {
  sessionHeldBefore,
  sessionHolderOf,
  tenantOfText,
  type CallerPorts,
} from '../../port-crossing.ts'
import type { Pushed } from '../../result-crossing.ts'

type Indexed = (tenant: string, execution: string) => Promise<string | null | undefined>

export type ModelCrossingDeps = Readonly<{
  /** Absent until the records row laid its ground: until then a call stays in this process. */
  peers: UnitPeers | undefined
  sessionOf(principal: unknown): string | undefined
  /** The session an execution advances a Run of: null when the tenant has no such execution, nothing when it cannot be read. */
  sessionOfExecution: Indexed
  issue(tenant: TenantId, session: string): Promise<unknown>
  place: CallerPorts['where']
}>

/** A model result is pushed under the principal of its call, so its session is read from its consumer: the work, or the work it is under. */
const sessionOfConsumer =
  (indexed: Indexed) =>
  async ({ tenant, consumer: { work } }: Pushed): Promise<string | undefined> => {
    if (typeof work !== 'string') return undefined
    const cut = work.lastIndexOf('/')
    for (const execution of cut > 0 ? [work, work.slice(0, cut)] : [work]) {
      const session = await indexed(tenant, execution).catch(() => undefined)
      if (session !== null) return session
    }
    return undefined
  }

/** In a worker of a daemon: calls reach the slot they are placed on, and results the process that holds their session. */
export function modelCrossing(
  deps: ModelCrossingDeps,
): (local: ModelCrossingLocal) => ModelCrossingBetween {
  return local => {
    const { peers, sessionOf, issue: principalFor, place: where } = deps
    if (peers === undefined) return {}
    const { self, ask } = peers
    const holderOf = sessionHolderOf(peers)
    const callee = { self, tenantOf: tenantOfText, holderOf, principalFor }
    const answered = [
      peers.answer(MODEL_CALL_TOPIC, answerModelCalls(callee, local.calls)),
      peers.answer(
        MODEL_RESULT_TOPIC,
        answerModelResults(callee, owner => local.receiverOf(owner) ?? undefined),
      ),
    ]
    const sender = { self, sessionOf: sessionOfConsumer(deps.sessionOfExecution), holderOf, ask }
    const located = locating({
      self,
      topic: MODEL_CALL_TOPIC,
      heldBefore: sessionHeldBefore(peers),
      ask,
      ...modelProbing,
      placed: where,
    })
    return {
      calls: crossingModelCalls({ self, sessionOf, where: located, ask }, local.calls),
      receiver: (_consumer, registered) =>
        registered === null ? null : crossingModelReceiver(sender, registered),
      close: () => {
        for (const takeAway of answered) takeAway()
      },
    }
  }
}
