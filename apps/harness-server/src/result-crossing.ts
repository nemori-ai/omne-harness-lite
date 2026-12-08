import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, type Outcome } from '@omne-harness/operation-result'
import type { AskAnswer } from '@omne-harness/sqlite-provider'
import type { ToolResultReceiver } from '@omne-harness/tool-contract'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import { isRecord, type HolderOf } from './port-crossing.ts'

export type Pushed = Readonly<{
  principal: unknown
  tenant: string
  consumer: Readonly<{ owner: string; work?: unknown }>
}>

export type ResultSenderPorts = Readonly<{
  self: string
  /** The session a result is for; nothing when this process cannot tell. */
  sessionOf(pushed: Pushed): string | undefined | Promise<string | undefined>
  holderOf: HolderOf
  ask(owner: string, topic: string, asking: unknown): Promise<AskAnswer>
}>

export type ResultReceiverPorts = Readonly<{
  self: string
  tenantOf(text: string): TenantId | undefined
  holderOf: HolderOf
  principalFor(tenant: TenantId, session: string): Promise<unknown>
}>

type Fields = Readonly<Record<string, unknown>>
type Delivery = Readonly<{ consumer: Readonly<{ owner: string }> }>
type Saved = Outcome<unknown, Readonly<{ kind: string }>>

/** A receiver of results as both the tool and the model runtime have it. */
type Pushes<D extends Delivery, S extends Saved> = Readonly<{
  push(
    input: Readonly<{
      access: Readonly<{ principal: unknown; tenant: TenantId }>
      delivery: D
      signal: AbortSignal
    }>,
  ): Promise<S>
}>

export type ResultReply =
  | Readonly<{ kind: 'done'; answer: unknown }>
  | Readonly<{ kind: 'elsewhere'; owner: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

type Names = Readonly<{ topic: string; dependency: string; malformed: string }>

function repliedBy(asked: AskAnswer): Fields {
  const answer: unknown = (asked as Fields)['answer']
  return isRecord(answer) ? answer : {}
}

const cannotTell = (diagnostic: string): ResultReply => ({ kind: 'unavailable', diagnostic })

/** The two ends of results that cross, for one runtime: its topic and the name its failures carry. */
export function resultCrossing<D extends Delivery, S extends Saved>(names: Names) {
  type Receiver = Pushes<D, S>
  const unreached: Saved = fail({ kind: 'unavailable', dependency: names.dependency })
  const notReached = unreached as S

  /** In the process of the slot: a result its own receiver cannot save goes to the process that holds the session. */
  function receiver(ports: ResultSenderPorts, registered: Receiver): Receiver {
    async function sent(asking: Fields, owner: string, follow: boolean): Promise<S> {
      const reply = await ports.ask(owner, names.topic, asking).then(repliedBy, () => ({}))
      const { kind, answer, owner: next } = reply as Fields
      if (kind === 'done' && isRecord(answer) && ('ok' in answer || 'failure' in answer))
        return answer as S
      const another =
        typeof next === 'string' && next !== '' && next !== owner && next !== ports.self
      return kind === 'elsewhere' && follow && another ? sent(asking, next, false) : notReached
    }
    return {
      async push(input) {
        const local = await registered.push(input)
        if ('ok' in local) return local
        const tenant = tenantCodec.encode(input.access.tenant)
        if (!tenant.ok) return local
        const { principal } = input.access
        const { consumer } = input.delivery
        const session = await ports.sessionOf({ principal, tenant: tenant.value, consumer })
        if (session === undefined) return local
        const holder = await ports.holderOf(tenant.value, session)
        if (holder?.live !== true || holder.owner === ports.self) return local
        const asking = { from: ports.self, tenant: tenant.value, session, delivery: input.delivery }
        return sent(asking, holder.owner, true)
      },
    }
  }

  /** In the process that holds the session: saves a result another process sends, through the receiver of its consumer. */
  function answer(
    ports: ResultReceiverPorts,
    registeredOf: (owner: string) => Receiver | undefined,
  ): (asking: unknown) => Promise<ResultReply> {
    return async asking => {
      const { from, tenant, session, delivery } = isRecord(asking) ? asking : {}
      const held = typeof tenant === 'string' ? ports.tenantOf(tenant) : undefined
      const consumer = isRecord(delivery) ? delivery['consumer'] : undefined
      const owner = isRecord(consumer) ? consumer['owner'] : undefined
      if (typeof from !== 'string' || typeof session !== 'string' || held === undefined)
        throw new TypeError(names.malformed)
      if (typeof owner !== 'string') throw new TypeError(names.malformed)
      const holder = await ports.holderOf(tenant as string, session)
      if (holder === undefined) return cannotTell('who holds the session cannot be told')
      if (holder?.live !== true) return cannotTell('nobody holds the session')
      if (holder.owner !== ports.self) return { kind: 'elsewhere', owner: holder.owner }
      const registered = registeredOf(owner)
      if (registered === undefined) return cannotTell('no receiver is registered for the consumer')
      const principal = await ports.principalFor(held, session)
      if (principal === undefined)
        return cannotTell('this process has no principal for the session')
      const access = { principal, tenant: held }
      const signal = new AbortController().signal
      return {
        kind: 'done',
        answer: await registered.push({ access, delivery: delivery as D, signal }),
      }
    }
  }
  return { receiver, answer }
}

export const TOOL_RESULT_TOPIC = 'tool.result'
export const MALFORMED_RESULT =
  'a tool result that crosses names who sends it, a tenant, a session, and a delivery with its consumer'

type ToolReceiver = ToolResultReceiver<unknown, ToolMessageContentBlock>
type ToolPushing = Parameters<ToolReceiver['push']>[0]

const tool = resultCrossing<ToolPushing['delivery'], Awaited<ReturnType<ToolReceiver['push']>>>({
  topic: TOOL_RESULT_TOPIC,
  dependency: 'tool-result-crossing',
  malformed: MALFORMED_RESULT,
})

export const crossingReceiver = tool.receiver
export const answerToolResults = tool.answer
