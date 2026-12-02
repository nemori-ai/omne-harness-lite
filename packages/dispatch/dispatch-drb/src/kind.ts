import {
  NO_CONTRIBUTION,
  settledOnWake,
  watchedBySubject,
  type Asker,
  type Bound,
  type Json,
  type OperationSpec,
  type ResourceKind,
  type ResourceRef,
} from '@omne-harness/drb-contract'

export const DISPATCH_AGENT_KIND = 'dispatch.agent'
const REPORTS_SOURCE = 'dispatch.reports'

type AgentType = 'master' | 'non-master'
export type DefinitionLook =
  | Readonly<{ kind: 'read'; type: AgentType | null }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What the kind asks of dispatch: the type of the definition of this name as the asker sees it now, or null when it sees none. */
export type DispatchMemberPorts = Readonly<{
  typeOf(asker: Asker, name: string): Promise<DefinitionLook>
  /** The event types of the source `dispatch.reports`: a definition is subscribed to by them. */
  events?: readonly string[]
}>

type Look =
  | Readonly<{ state: 'found'; name: string; type: AgentType }>
  | Readonly<{ state: 'not-found' }>
  | Readonly<{ state: 'basis-unavailable'; reason: string }>

type JsonObject = { readonly [key: string]: Json }

const NOT_FOUND = 'no agent definition of this name can be dispatched to, or you may not see it'
const WRITTEN =
  'an agent definition by its name, no scope: {"kind":"dispatch.agent","identity":"designer"}'

async function lookAt(ports: DispatchMemberPorts, ref: ResourceRef, asker: Asker): Promise<Look> {
  if (ref.scope !== undefined) return { state: 'not-found' }
  const look = await ports.typeOf(asker, ref.identity).catch(
    (error: unknown) =>
      ({
        kind: 'unavailable',
        reason: `dispatch could not be asked: ${error instanceof Error ? error.message : 'it threw'}`,
      }) as const,
  )
  if (look.kind === 'unavailable') return { state: 'basis-unavailable', reason: look.reason }
  return look.type === null
    ? { state: 'not-found' }
    : { state: 'found', name: ref.identity, type: look.type }
}

/** A throw is how the protocol hears that a question whose answer has no such state could not be answered. */
function seen(look: Look): Extract<Look, { state: 'found' }> | null {
  if (look.state === 'basis-unavailable') throw new Error(look.reason)
  return look.state === 'found' ? look : null
}

/** Handing a task over and reading what it delivered is a delegate: spawn needs a moment of the
 * conversation that a program call has not, and a handoff has no report. A delegate can be withdrawn. */
const MODE = 'delegate'

const asObject = (input: Json): JsonObject | null =>
  input !== null && typeof input === 'object' && !Array.isArray(input)
    ? (input as JsonObject)
    : null

function bindingTo(name: string): OperationSpec['bind'] {
  return input => {
    const given = asObject(input ?? {})
    if (given === null) return { ok: false, reason: 'the input is not an object of parameters' }
    if (given['agent'] !== undefined && given['agent'] !== name)
      return {
        ok: false,
        reason: `this member is the agent definition ${name}; ${JSON.stringify(given['agent'])} leaves it`,
      }
    if (given['mode'] !== undefined && given['mode'] !== MODE)
      return {
        ok: false,
        reason: `a task handed over through a DRB is a ${MODE}: ${JSON.stringify(given['mode'])} would need a moment of this conversation to fork at or would give no report`,
      }
    return { ok: true, arguments: { ...given, agent: name, mode: MODE } }
  }
}

const passThrough: OperationSpec['bind'] = (input): Bound => {
  const given = asObject(input ?? {})
  return given === null
    ? { ok: false, reason: 'the input is not an object of parameters' }
    : { ok: true, arguments: given }
}

const ofDispatch = {
  type: 'object',
  properties: { dispatch: { type: 'string', description: 'The id the dispatch answered.' } },
  required: ['dispatch'],
}

function operationsOf({ name }: Extract<Look, { state: 'found' }>): OperationSpec[] {
  return [
    {
      name: 'dispatch',
      summary: `Hand one piece of work to the agent ${name}, and wait for its report.`,
      parameters: {
        type: 'object',
        properties: {
          instruction: { type: 'string' },
          expectation: { type: 'string' },
        },
        required: ['instruction'],
      },
      target: { tool: 'Agents', command: 'dispatch' },
      bind: bindingTo(name),
      effect: 'external',
    },
    {
      name: 'show',
      summary:
        'Read one dispatch: its state, its report (truncated tells when it was cut), and where the report went.',
      parameters: ofDispatch,
      target: { tool: 'Agents', command: 'show' },
      bind: passThrough,
      effect: 'internal',
    },
    {
      name: 'withdraw',
      summary: 'Withdraw a dispatch before its report.',
      parameters: ofDispatch,
      target: { tool: 'Agents', command: 'withdraw' },
      bind: passThrough,
      effect: 'internal',
    },
  ]
}

/** The DRB resource kind `dispatch.agent`: an agent definition that work can be handed to. */
export function createAgentKind(ports: DispatchMemberPorts): ResourceKind {
  const kind: ResourceKind = {
    title: '派发的 Agent 定义',
    reference: WRITTEN,
    async resolve(ref, asker) {
      const look = await lookAt(ports, ref, asker)
      if (look.state !== 'found') return look
      return {
        state: 'found',
        title: look.name,
        describe: `Agent 定义 ${look.name}（${look.type === 'master' ? 'master' : 'non-master'}）`,
      }
    },
    async availability(ref, asker) {
      const look = await lookAt(ports, ref, asker)
      if (look.state === 'found') return { state: 'ready' }
      return look.state === 'not-found' ? { state: 'unavailable', reason: NOT_FOUND } : look
    },
    async operations(ref, _role, asker) {
      const found = seen(await lookAt(ports, ref, asker))
      return found === null
        ? { state: 'unsupported', reason: NOT_FOUND }
        : { state: 'supported', value: operationsOf(found) }
    },
    async changes(ref, asker) {
      const found = seen(await lookAt(ports, ref, asker))
      return found === null
        ? { state: 'unsupported', reason: NOT_FOUND }
        : watchedBySubject(REPORTS_SOURCE, ports.events, found.name)
    },
    contributes: async () => NO_CONTRIBUTION,
    async settle(ref, event, _drb, asker) {
      return event === 'wake'
        ? settledOnWake(await kind.availability(ref, asker))
        : { state: 'done' }
    },
  }
  return kind
}
