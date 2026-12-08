import { fail } from '@omne-harness/operation-result'
import type { ToolRuntime } from '@omne-harness/tool-contract'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import { UNNAMED_CALL, tookUnless, type Locating } from './call-location.ts'
import {
  answerCalls,
  crossingCalls,
  isRecord,
  type CalleePorts,
  type CallerPorts,
  type CallReply,
  type CrossedPort,
} from './port-crossing.ts'

export type { CalleePorts, CallerPorts, Holder, HolderOf } from './port-crossing.ts'

export const TOOL_CALL_TOPIC = 'tool.call'
export const MALFORMED_CROSSING =
  'a tool call that crosses names who asks, a tenant, a session, an operation and its input'

type Tools = ToolRuntime<unknown, ToolMessageContentBlock>

/** The operations a session's process sends to the slot of a call; everything else of the runtime stays where it is. */
export type CrossedTools = Readonly<{
  invoke: Tools['invoke']
  queries: Pick<Tools['queries'], 'contact' | 'queryOperation'>
  commands: Pick<Tools['commands'], 'control'>
}>

export type CallOp = 'invoke' | 'contact' | 'control' | 'queryOperation'

const DENIED = { kind: 'denied', action: 'tool-call-crossing' } as const
const unavailable = (diagnostic: string) =>
  ({ kind: 'unavailable', dependency: 'tool-call-crossing', diagnostic }) as const

const TOOL: CrossedPort<CallOp> = {
  topic: TOOL_CALL_TOPIC,
  malformed: MALFORMED_CROSSING,
  lost(op, diagnostic) {
    if (op === 'invoke') return { kind: 'association-unknown' }
    const failure = unavailable(diagnostic)
    return op === 'control' ? { kind: 'rejected', failure } : fail(failure)
  },
  denied: op =>
    op === 'invoke' || op === 'control' ? { kind: 'rejected', failure: DENIED } : fail(DENIED),
}

const opsOf = (local: CrossedTools) => ({
  invoke: (input: never) => local.invoke(input),
  contact: (input: never) => local.queries.contact(input),
  queryOperation: (input: never) => local.queries.queryOperation(input),
  control: (input: never) => local.commands.control(input),
})

export function answerToolCalls(
  ports: CalleePorts,
  local: CrossedTools,
): (asking: unknown) => Promise<CallReply> {
  return answerCalls(TOOL, ports, opsOf(local))
}

export function crossingTools(ports: CallerPorts, local: CrossedTools): CrossedTools {
  const cross = crossingCalls(TOOL, ports, opsOf(local))
  return {
    invoke: input => cross('invoke', input) as never,
    queries: {
      contact: input => cross('contact', input) as never,
      queryOperation: input => cross('queryOperation', input) as never,
    },
    commands: { control: input => cross('control', input) as never },
  }
}

type Asked = Parameters<CallerPorts['where']>[0]

/** How the slots a session's earlier holders ran are asked for a tool call: by its reference, which a hand-over does not have yet and the host foretells. */
export function toolProbing(
  referenceOf: (tenant: Asked['tenant'], consumer: never) => string | undefined,
): Pick<Locating, 'probe' | 'callOf'> {
  const named = ({ op, tenant, input }: Asked): string | undefined => {
    if (op === 'queryOperation') return undefined
    const { reference, request } = input
    if (op !== 'invoke') return typeof reference === 'string' ? reference : undefined
    return isRecord(request) ? referenceOf(tenant, request['consumer'] as never) : undefined
  }
  return {
    callOf: named,
    probe(asked) {
      if (asked.op === 'queryOperation')
        return { op: asked.op, input: asked.input, took: tookUnless('not-committed') }
      const reference = named(asked)
      if (reference === undefined) throw new Error(UNNAMED_CALL)
      return { op: 'contact', input: { reference }, took: tookUnless('not-accepted') }
    },
  }
}
