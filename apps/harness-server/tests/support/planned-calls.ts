import type { GatewayScript } from '../fixtures/model-gateway.ts'
import { lastMessageOf, nextCallOf } from './tools-flow.ts'
import {
  historyOf,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from './release-tree.ts'

export type PlannedCall = Readonly<{
  tool: string
  command: string
  params: Record<string, unknown>
  /** What the call is for; a command that may run in the background needs one. */
  intent?: string
}>
type Message = Readonly<{ role: string; content: unknown; tool_calls?: readonly unknown[] }>

const textOf = (message: Message): string =>
  typeof message.content === 'string' ? message.content : JSON.stringify(message.content)

/** A user message that tells the scripted model which calls to make in each of its next steps. */
export const plan = (...steps: readonly (readonly PlannedCall[])[]): string =>
  `PLAN ${JSON.stringify(steps)} END`

export const files = (command: string, params: Record<string, unknown>): PlannedCall => ({
  tool: 'Files',
  command,
  params,
})

export const extensions = (command: string, params: Record<string, unknown>): PlannedCall => ({
  tool: 'OmneExtensions',
  command,
  params,
})

export const skills = (command: string, params: Record<string, unknown>): PlannedCall => ({
  tool: 'Skills',
  command,
  params,
})

export const extensionPoints = (command: string, params: Record<string, unknown>): PlannedCall => ({
  tool: 'OmneExtensionPoints',
  command,
  params,
})

const argumentsOf = ({ tool, command, params, intent }: PlannedCall) =>
  tool === 'Files'
    ? { command, intent: 'test call', params }
    : intent === undefined
      ? { command, params }
      : { command, intent, params }

/** The model makes the calls of the step it is at: one step for each of its earlier turns with calls. */
export const plannedModel: GatewayScript = toolCallsByRequest(body => {
  const { messages } = JSON.parse(body) as { messages: readonly Message[] }
  const at = messages.findLastIndex(
    message => message.role === 'user' && /PLAN /u.test(textOf(message)),
  )
  const found = at < 0 ? null : /PLAN (.*) END/su.exec(textOf(messages[at]!))?.[1]
  if (found === null || found === undefined) return []
  const text =
    typeof messages[at]!.content === 'string' ? found : (JSON.parse(`"${found}"`) as string)
  const steps = JSON.parse(text) as readonly (readonly PlannedCall[])[]
  const done = messages
    .slice(at + 1)
    .filter(message => message.role === 'assistant' && (message.tool_calls?.length ?? 0) > 0).length
  return (steps[done] ?? []).map((call, index) => ({
    id: `call_${String(at)}_${String(done)}_${String(index)}`,
    tool: call.tool,
    arguments: JSON.stringify(argumentsOf(call)),
  }))
})

/** Sends a plan into a session, waits for that run to end, and gives the tool results it added. */
export function askerIn(tree: ReleaseTree) {
  const progress = new Map<string, { runs: number; results: number }>()
  return async (
    session: string,
    ...steps: readonly (readonly PlannedCall[])[]
  ): Promise<string> => {
    const at = progress.get(session) ?? { runs: 0, results: 0 }
    progress.set(session, at)
    at.runs += 1
    const sent = await tree.cli(['send-input', '--session', session, '--text', plan(...steps)])
    if (sent.status !== 0) throw new Error(`send-input failed: ${sent.stderr}`)
    const wanted = at.runs
    const entries = await pollUntil(
      `run ${String(wanted)} to end`,
      () => historyOf(tree, session),
      seen => seen.filter(entry => entry.kind === 'run.terminal').length >= wanted,
    )
    const results = toolResults(entries)
    const fresh = results.slice(at.results)
    at.results = results.length
    return fresh.join('\n')
  }
}

type ChatMessage = Readonly<{
  role: string
  content: unknown
  tool_call_id?: string
  tool_calls?: readonly Readonly<{ id: string; function: Readonly<{ arguments: string }> }>[]
}>
const recovers = (message: ChatMessage) =>
  message.tool_calls?.every(call => call.function.arguments.includes('"read_result"')) === true

/** The recovery call a forward not yet ended names (pending, or its association not yet confirmed), as Tools tells the model to copy it. */
function recoveryOf(message: ChatMessage | undefined): unknown {
  if (message?.role !== 'tool' || typeof message.content !== 'string') return undefined
  return nextCallOf(message.content)
}

// The planned model, which also does what Tools asks of a forward still pending: it reads the result
// with the recovery call before the next step, and those reads are not steps of the plan.
export const plannedFollowing: GatewayScript = request => {
  const body = JSON.parse(request.body) as { messages: readonly ChatMessage[] }
  // The session may put a reminder of changed runtime context after the answer of Tools.
  const next = recoveryOf(lastMessageOf(request.body) as ChatMessage | undefined)
  if (next !== undefined) {
    const id = `recover_${String(body.messages.length)}`
    return toolCallsByRequest(() => [{ id, tool: 'Tools', arguments: JSON.stringify(next) }])(
      request,
    )
  }
  const reads = new Set(
    body.messages
      .filter(recovers)
      .flatMap(message => message.tool_calls?.map(call => call.id) ?? []),
  )
  const messages = body.messages.filter(
    message =>
      !recovers(message) &&
      !(message.tool_call_id !== undefined && reads.has(message.tool_call_id)),
  )
  return plannedModel({ ...request, body: JSON.stringify({ ...body, messages }) })
}
