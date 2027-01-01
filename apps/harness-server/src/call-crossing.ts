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

/** The operations that find a call by its reference: a session's process sends them to the slot whose records keep the call. */
export type CrossedTools = Readonly<{
  invoke: Tools['invoke']
  queries: Tools['queries']
  commands: Tools['commands']
  content: Tools['content']
  /** The calls of one slot; asked of each slot, for no reference says where they are. */
  forwarded: NonNullable<Tools['forwarded']>
}>

type QueryOp = keyof Tools['queries']
type CommandOp = keyof Tools['commands']
export type CallOp = 'invoke' | QueryOp | CommandOp | 'readContent' | 'forwarded'

const QUERY_OPS: readonly QueryOp[] = [
  'lookup',
  'contact',
  'queryOperation',
  'readProcess',
  'readWait',
  'readDiagnostics',
  'readResult',
  'account',
  'readOutput',
]
const COMMAND_OPS: readonly CommandOp[] = ['control', 'releaseDelivery']
const isCommand = (op: CallOp): boolean => (COMMAND_OPS as readonly CallOp[]).includes(op)

const DENIED = { kind: 'denied', action: 'tool-call-crossing' } as const
const unavailable = (diagnostic: string) =>
  ({ kind: 'unavailable', dependency: 'tool-call-crossing', diagnostic }) as const

const TOOL: CrossedPort<CallOp> = {
  topic: TOOL_CALL_TOPIC,
  malformed: MALFORMED_CROSSING,
  lost(op, diagnostic) {
    if (op === 'invoke') return { kind: 'association-unknown' }
    const failure = unavailable(diagnostic)
    return isCommand(op) ? { kind: 'rejected', failure } : fail(failure)
  },
  denied: op =>
    op === 'invoke' || isCommand(op) ? { kind: 'rejected', failure: DENIED } : fail(DENIED),
}

type Local = (input: never) => Promise<unknown>

function opsOf(local: CrossedTools): Readonly<Record<CallOp, Local>> {
  const ops: Partial<Record<CallOp, Local>> = {
    invoke: input => local.invoke(input),
    readContent: input => local.content.read(input),
    forwarded: input => local.forwarded(input),
  }
  for (const op of QUERY_OPS) ops[op] = input => (local.queries[op] as Local)(input)
  for (const op of COMMAND_OPS) ops[op] = input => (local.commands[op] as Local)(input)
  return ops as Record<CallOp, Local>
}

export function answerToolCalls(
  ports: CalleePorts,
  local: CrossedTools,
): (asking: unknown) => Promise<CallReply> {
  return answerCalls(TOOL, ports, opsOf(local))
}

export function crossingTools(ports: CallerPorts, local: CrossedTools): CrossedTools {
  const cross = crossingCalls(TOOL, ports, opsOf(local))
  const sent = <K extends string>(ops: readonly K[]) =>
    Object.fromEntries(ops.map(op => [op, (input: unknown) => cross(op as CallOp, input)]))
  return {
    invoke: input => cross('invoke', input) as never,
    queries: sent(QUERY_OPS) as unknown as Tools['queries'],
    commands: sent(COMMAND_OPS) as unknown as Tools['commands'],
    content: { read: input => cross('readContent', input) as never },
    forwarded: input => cross('forwarded', input) as never,
  }
}

type Asked = Parameters<CallerPorts['where']>[0]

/** How the other slots a tool call may have been placed on are asked for it: by its reference, which a hand-over does not have yet and the host foretells. */
export function toolProbing(
  referenceOf: (tenant: Asked['tenant'], consumer: never) => string | undefined,
): Pick<Locating, 'probe' | 'callOf'> {
  const named = ({ op, tenant, input }: Asked): string | undefined => {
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
