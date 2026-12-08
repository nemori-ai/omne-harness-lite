import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { AskAnswer } from '@omne-harness/sqlite-provider'
import type { ConsumerRef, ToolRuntime } from '@omne-harness/tool-contract'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'

export const TOOL_CALL_TOPIC = 'tool.call'

type Tools = ToolRuntime<unknown, ToolMessageContentBlock>

/** The operations a session's process sends to the slot of a call; everything else of the runtime stays where it is. */
export type CrossedTools = Readonly<{
  invoke: Tools['invoke']
  queries: Pick<Tools['queries'], 'contact' | 'queryOperation'>
  commands: Pick<Tools['commands'], 'control'>
}>

const OPS = ['invoke', 'contact', 'control', 'queryOperation'] as const
export type CallOp = (typeof OPS)[number]

type Input = Readonly<Record<string, unknown>>
type Unreadable = Readonly<{ kind: 'unavailable' }>

export type Holder = Readonly<{ owner: string; live: boolean }>

export type CalleePorts = Readonly<{
  tenantOf(text: string): TenantId | undefined
  consumerOf(
    tenant: TenantId,
    reference: string,
  ): Promise<Outcome<ConsumerRef, Unreadable | Readonly<{ kind: 'not-accepted' }>>>
  sessionOf(
    tenant: string,
    execution: string,
  ): Promise<Outcome<string, Unreadable | Readonly<{ kind: 'absent' }>>>
  holderOf(tenant: string, session: string): Promise<Holder | null | undefined>
  principalFor(tenant: TenantId): unknown
}>

export type CallerPorts = Readonly<{
  self: string
  where(
    asked: Readonly<{ op: CallOp; tenant: TenantId; input: Input }>,
  ): Promise<string | undefined>
  ask(owner: string, topic: string, asking: unknown): Promise<AskAnswer>
}>

export type CallReply =
  | Readonly<{ kind: 'done'; answer: unknown }>
  | Readonly<{ kind: 'refused'; why: 'not-holder' | 'not-known' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

type Asked = Readonly<{
  from: string
  tenant: string
  held: TenantId
  op: CallOp
  input: Input
  about: string
}>

const isRecord = (value: unknown): value is Input => typeof value === 'object' && value !== null
const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

function executionOf(input: Input): string | undefined {
  const request = input['request']
  const consumer = isRecord(request) ? request['consumer'] : undefined
  return isRecord(consumer) ? textOf(consumer['work']) : undefined
}

const aboutOf = (op: CallOp, input: Input): string | undefined => {
  if (op === 'invoke') return executionOf(input)
  return textOf(input[op === 'queryOperation' ? 'operation' : 'reference'])
}

export const MALFORMED_CROSSING =
  'a tool call that crosses names who asks, a tenant, an operation and what it is about'

function askedOf(ports: CalleePorts, asking: unknown): Asked {
  const { from, tenant, op, input } = isRecord(asking) ? asking : {}
  const said = textOf(tenant)
  const held = said === undefined ? undefined : ports.tenantOf(said)
  const known = OPS.find(each => each === op)
  const about = known !== undefined && isRecord(input) ? aboutOf(known, input) : undefined
  if (typeof from !== 'string' || held === undefined || about === undefined)
    throw new TypeError(MALFORMED_CROSSING)
  return { from, tenant: said as string, held, op: known as CallOp, input: input as Input, about }
}

const cannotTell = (diagnostic: string): CallReply => ({ kind: 'unavailable', diagnostic })

/** The execution the call belongs to, by this slot's own record of it; a reply when there is no telling. */
async function executionIn(ports: CalleePorts, asked: Asked): Promise<string | CallReply> {
  if (asked.op === 'invoke') return asked.about
  const kept = await ports.consumerOf(asked.held, asked.about)
  if ('ok' in kept) return kept.ok.work
  if (kept.failure.kind === 'unavailable')
    return cannotTell('the record of the call is not readable')
  return asked.op === 'contact'
    ? { kind: 'done', answer: succeed({ kind: 'not-accepted' }) }
    : { kind: 'refused', why: 'not-known' }
}

/** Whether the one that asks holds, now, the session the execution is of; null when it does. */
async function notTheHolder(
  ports: CalleePorts,
  asked: Asked,
  execution: string,
): Promise<CallReply | null> {
  const session = await ports.sessionOf(asked.tenant, execution)
  if ('failure' in session)
    return cannotTell(`the session of the execution is ${session.failure.kind}`)
  const holder = await ports.holderOf(asked.tenant, session.ok)
  if (holder === undefined) return cannotTell('who holds the session cannot be told')
  return holder?.owner === asked.from && holder.live ? null : { kind: 'refused', why: 'not-holder' }
}

function done(local: CrossedTools, op: CallOp, input: Input): Promise<unknown> {
  switch (op) {
    case 'invoke':
      return local.invoke(input as never)
    case 'contact':
      return local.queries.contact(input as never)
    case 'queryOperation':
      return local.queries.queryOperation(input as never)
    case 'control':
      return local.commands.control(input as never)
  }
}

/** In the process of the slot: does what a session's process asks, once it knows that process holds the session. */
export function answerToolCalls(
  ports: CalleePorts,
  local: CrossedTools,
): (asking: unknown) => Promise<CallReply> {
  return async asking => {
    const asked = askedOf(ports, asking)
    if (asked.op !== 'queryOperation') {
      const execution = await executionIn(ports, asked)
      if (typeof execution !== 'string') return execution
      const refusal = await notTheHolder(ports, asked, execution)
      if (refusal !== null) return refusal
    }
    const principal = ports.principalFor(asked.held)
    if (principal === undefined) return cannotTell('this process has no principal for the tenant')
    const answer = await done(local, asked.op, { ...asked.input, principal, tenant: asked.held })
    return { kind: 'done', answer }
  }
}

type Lost = Readonly<{ kind: 'denied' }> | Readonly<{ kind: 'lost'; diagnostic: string }>
type Crossed = Readonly<{ kind: 'done'; answer: unknown }> | Lost

const lost = (diagnostic: string): Crossed => ({ kind: 'lost', diagnostic })

function crossedOf(asked: AskAnswer): Crossed {
  if (asked.kind !== 'answered') return lost(asked.diagnostic)
  const reply = isRecord(asked.answer) ? asked.answer : {}
  if (reply['kind'] === 'done') return { kind: 'done', answer: reply['answer'] }
  if (reply['kind'] === 'refused') return { kind: 'denied' }
  return lost(
    reply['kind'] === 'unavailable'
      ? String(reply['diagnostic'])
      : 'the answer is none this process knows',
  )
}

const failureOf = (crossed: Lost) =>
  crossed.kind === 'denied'
    ? ({ kind: 'denied', action: 'tool-call-crossing' } as const)
    : ({
        kind: 'unavailable',
        dependency: 'tool-call-crossing',
        diagnostic: crossed.diagnostic,
      } as const)

/** In the process of the session: sends a call to the process of its slot, and a call of this slot to this runtime. */
export function crossingTools(ports: CallerPorts, local: CrossedTools): CrossedTools {
  async function cross(op: CallOp, given: unknown): Promise<Crossed | undefined> {
    const { principal: _principal, tenant, ...input } = given as Input & { tenant: TenantId }
    const owner = await ports.where({ op, tenant, input })
    if (owner === undefined || owner === ports.self) return undefined
    const said = tenantCodec.encode(tenant)
    if (!said.ok) return lost('the tenant has no text')
    const asking = { from: ports.self, tenant: said.value, op, input }
    return ports
      .ask(owner, TOOL_CALL_TOPIC, asking)
      .then(crossedOf, (error: unknown) =>
        lost(error instanceof Error ? error.message : String(error)),
      )
  }
  const asReply = (crossed: Crossed): unknown =>
    crossed.kind === 'done' ? crossed.answer : fail(failureOf(crossed))
  return {
    invoke: async input => {
      const crossed = await cross('invoke', input)
      if (crossed === undefined) return local.invoke(input)
      if (crossed.kind === 'done') return crossed.answer as never
      return crossed.kind === 'lost'
        ? { kind: 'association-unknown' }
        : { kind: 'rejected', failure: failureOf(crossed) }
    },
    queries: {
      contact: async input => {
        const crossed = await cross('contact', input)
        return crossed === undefined ? local.queries.contact(input) : (asReply(crossed) as never)
      },
      queryOperation: async input => {
        const crossed = await cross('queryOperation', input)
        return crossed === undefined
          ? local.queries.queryOperation(input)
          : (asReply(crossed) as never)
      },
    },
    commands: {
      control: async input => {
        const crossed = await cross('control', input)
        if (crossed === undefined) return local.commands.control(input)
        return crossed.kind === 'done'
          ? (crossed.answer as never)
          : { kind: 'rejected', failure: failureOf(crossed) }
      },
    },
  }
}
