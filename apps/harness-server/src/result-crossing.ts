import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail } from '@omne-harness/operation-result'
import type { AskAnswer } from '@omne-harness/sqlite-provider'
import type { ToolResultReceiver } from '@omne-harness/tool-contract'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import type { HolderOf } from './call-crossing.ts'

export const TOOL_RESULT_TOPIC = 'tool.result'
export const MALFORMED_RESULT =
  'a tool result that crosses names who sends it, a tenant, a session, and a delivery with its consumer'

type Receiver = ToolResultReceiver<unknown, ToolMessageContentBlock>
type Pushing = Parameters<Receiver['push']>[0]
type Pushed = Awaited<ReturnType<Receiver['push']>>

export type ResultSenderPorts = Readonly<{
  self: string
  sessionOf(principal: unknown): string | undefined
  holderOf: HolderOf
  ask(owner: string, topic: string, asking: unknown): Promise<AskAnswer>
}>

export type ResultReceiverPorts = Readonly<{
  self: string
  tenantOf(text: string): TenantId | undefined
  holderOf: HolderOf
  principalFor(tenant: TenantId, session: string): Promise<unknown>
}>

export type ResultReply =
  | Readonly<{ kind: 'done'; answer: Pushed }>
  | Readonly<{ kind: 'elsewhere'; owner: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

type Fields = Readonly<Record<string, unknown>>
const isRecord = (value: unknown): value is Fields => typeof value === 'object' && value !== null

const NO_RECEIVER: Pushed = fail({ kind: 'unavailable', dependency: 'tool-result-receiver' })
const NOT_REACHED: Pushed = fail({ kind: 'unavailable', dependency: 'tool-result-crossing' })

function repliedBy(asked: AskAnswer): Fields {
  const answer: unknown = (asked as Fields)['answer']
  return isRecord(answer) ? answer : {}
}

/** In the process of the slot: a result its own receiver cannot save goes to the process that holds the session. */
export function crossingReceiver(
  ports: ResultSenderPorts,
  registered: Receiver | undefined,
): Receiver {
  async function sent(asking: Fields, owner: string, follow: boolean): Promise<Pushed> {
    const reply = await ports.ask(owner, TOOL_RESULT_TOPIC, asking).then(repliedBy, () => ({}))
    const { kind, answer, owner: next } = reply as Fields
    if (kind === 'done' && isRecord(answer) && ('ok' in answer || 'failure' in answer))
      return answer as Pushed
    const another = typeof next === 'string' && next !== '' && next !== owner && next !== ports.self
    return kind === 'elsewhere' && follow && another ? sent(asking, next, false) : NOT_REACHED
  }
  return {
    async push(input: Pushing): Promise<Pushed> {
      const local = registered === undefined ? NO_RECEIVER : await registered.push(input)
      if ('ok' in local) return local
      const session = ports.sessionOf(input.access.principal)
      const tenant = tenantCodec.encode(input.access.tenant)
      if (session === undefined || !tenant.ok) return local
      const holder = await ports.holderOf(tenant.value, session)
      if (holder?.live !== true || holder.owner === ports.self) return local
      const asking = { from: ports.self, tenant: tenant.value, session, delivery: input.delivery }
      return sent(asking, holder.owner, true)
    },
  }
}

const cannotTell = (diagnostic: string): ResultReply => ({ kind: 'unavailable', diagnostic })

type Sent = Readonly<{
  held: TenantId
  tenant: string
  session: string
  delivery: Pushing['delivery']
}>

function sentOf(ports: ResultReceiverPorts, asking: unknown): Sent {
  const { from, tenant, session, delivery } = isRecord(asking) ? asking : {}
  const held = typeof tenant === 'string' ? ports.tenantOf(tenant) : undefined
  const consumer = isRecord(delivery) ? delivery['consumer'] : undefined
  const owner = isRecord(consumer) ? consumer['owner'] : undefined
  if (typeof from !== 'string' || typeof session !== 'string' || held === undefined)
    throw new TypeError(MALFORMED_RESULT)
  if (typeof owner !== 'string') throw new TypeError(MALFORMED_RESULT)
  return { held, tenant: tenant as string, session, delivery: delivery as Pushing['delivery'] }
}

/** In the process that holds the session: saves a result another process sends, through the receiver of its consumer. */
export function answerToolResults(
  ports: ResultReceiverPorts,
  registeredOf: (owner: string) => Receiver | undefined,
): (asking: unknown) => Promise<ResultReply> {
  return async asking => {
    const { held, tenant, session, delivery } = sentOf(ports, asking)
    const holder = await ports.holderOf(tenant, session)
    if (holder === undefined) return cannotTell('who holds the session cannot be told')
    if (holder?.live !== true) return cannotTell('nobody holds the session')
    if (holder.owner !== ports.self) return { kind: 'elsewhere', owner: holder.owner }
    const receiver = registeredOf(delivery.consumer.owner)
    if (receiver === undefined) return cannotTell('no receiver is registered for the consumer')
    const principal = await ports.principalFor(held, session)
    if (principal === undefined) return cannotTell('this process has no principal for the session')
    const access = { principal, tenant: held }
    const answer = await receiver.push({ access, delivery, signal: new AbortController().signal })
    return { kind: 'done', answer }
  }
}
