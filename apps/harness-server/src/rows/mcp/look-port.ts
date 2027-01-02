import { randomUUID } from 'node:crypto'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { tenantCodec, type Access, type TenantId } from '@omne-harness/legal-identity'
import { failureText } from '@omne-harness/mcp-bridge'
import {
  WIRE_LIMITS,
  isEndpointHolding,
  isEndpointName,
  parseEndpointBody,
  type ActionDiscovery,
  type ActionInvoker,
  type ActionName,
  type CallOutcome,
  type CatalogView,
  type CorrelationKey,
  type DeliveredContent,
  type EndpointRef,
  type KnownAction,
  type Millis,
  type NotSentReason,
  type OperationFailure,
} from '@omne-harness/mcp-contract'
import type { AdoptionView } from '@omne-harness/mcp-contract/provider'
import {
  PORTS_POINT,
  memberItemId,
  type PortCaller,
  type PortItem,
} from '@omne-harness/plugin-host-local'
import type { Outcome } from '@omne-harness/operation-result'
import type { PortAnswer, PortData, PortFactory } from '@omne-harness/plugin-protocol'
import { canonicalDigest } from '@omne-harness/tool'
import { MCP_CATEGORY } from './endpoints.ts'
import { placedHolding } from './placed-governed.ts'

export const LOOK_PORT = 'mcp'

export type GateLevel = 'auto' | 'ask' | 'deny' | 'unknown'

export type LookDeps = Readonly<{
  adoption(): Pick<AdoptionView<unknown, unknown>, 'endpoint'> | undefined
  /** The holding of the plugin that asks; absent for one the tenant holds not, an official one. */
  held(tenant: TenantId, plugin: string): Promise<Outcome<string | 'absent', 'unavailable'>>
  level(tenant: TenantId, plugin: string, gate: string): Promise<GateLevel>
  discovery: Pick<ActionDiscovery<unknown>, 'current' | 'refresh'>
  invoker: Pick<ActionInvoker<unknown>, 'invoke' | 'cancelTask'>
  connectBound: Millis
  timeoutMs: number
  maxBytes: number
  everyMs: number
  now?: () => number
}>

type Refusal =
  | 'not-yours'
  | 'not-a-look'
  | 'denied'
  | 'asks-person'
  | 'too-soon'
  | 'no-such-action'
  | 'needs-person'
  | 'peer-refused'
  | 'not-answered-at-once'
  | 'too-large'

// Only the words of a refusal cross to the code of a plugin, so what it is about stands after its name.
const refused = (reason: Refusal, about?: string): PortAnswer => ({
  outcome: 'refused',
  reason: about === undefined ? reason : `${reason}: ${about}`,
})
const peerRefused = (words: string, code?: number): PortAnswer =>
  refused('peer-refused', code === undefined ? words : `(code ${code}) ${words}`)
const unavailable = (reason: string): PortAnswer => ({ outcome: 'unavailable', reason })
const UNKNOWN: PortAnswer = { outcome: 'unknown' }
const NOT_LISTED = unavailable('the actions of the endpoint could not be taken now')

const isAnswer = (value: object): value is PortAnswer => 'outcome' in value

/** The gate an action may be looked at through: one that names it and has no ceiling. */
async function gateToLook(
  deps: LookDeps,
  access: Access<unknown>,
  ref: EndpointRef,
  action: string,
): Promise<Readonly<{ gate: string }> | PortAnswer> {
  const adopted = await deps.adoption()?.endpoint(access, ref)
  if (adopted === undefined || 'failure' in adopted)
    return unavailable('whether this plugin brings the endpoint could not be read now')
  if (adopted.ok === 'not-adopted') return refused('not-yours')
  const definition = parseEndpointBody(adopted.ok.body, ref.name)
  if ('failure' in definition) return unavailable('the endpoint could not be read now')
  const gate = definition.ok.gates?.find(each => each.actions?.includes(action))
  return gate === undefined || gate.ceiling !== undefined
    ? refused('not-a-look')
    : { gate: gate.id }
}

const LEVELS: Readonly<Record<Exclude<GateLevel, 'auto'>, PortAnswer>> = {
  ask: refused('asks-person'),
  deny: refused('denied'),
  unknown: unavailable('the permission of these actions could not be read now'),
}

function notDone(failure: OperationFailure | NotSentReason): PortAnswer {
  const why = failureText(failure)
  switch (failure.kind) {
    case 'not-available-to-you':
    case 'blocked':
      return refused('denied')
    case 'action-unavailable':
      return refused('no-such-action')
    case 'config-missing':
    case 'config-invalid':
    case 'authorization-required':
      return refused('needs-person', why)
    case 'credential-unavailable':
      return failure.cause === 'unknown' ? unavailable(why) : refused('needs-person', why)
    case 'error-answer':
      return peerRefused(failure.message, failure.code)
    case 'effect-unknown':
      return UNKNOWN
    case 'unknown':
    case 'connection-unavailable':
    case 'answer-malformed':
    case 'correlation-key-in-use':
    case 'cancelled':
    case 'definition-changed':
      return unavailable(why)
  }
}

/** Whether what is known of the actions must be taken anew: it never was, or the endpoint was lost since. */
const isStale = (view: CatalogView): boolean =>
  view.kind === 'not-acquired' ||
  view.actions.some(
    ({ availability }) =>
      availability.kind === 'unavailable' && availability.reason === 'connection-unavailable',
  )

async function actionOf(
  deps: LookDeps,
  access: Access<unknown>,
  ref: EndpointRef,
  action: string,
  signal: AbortSignal,
): Promise<KnownAction | PortAnswer> {
  const first = await deps.discovery.current(access, ref)
  if ('failure' in first) return notDone(first.failure)
  let view = first.ok
  if (isStale(view)) {
    const { connectBound } = deps
    const taken = await deps.discovery.refresh(access, { ref, connectBound, signal })
    if ('failure' in taken)
      return taken.failure.kind === 'effect-unknown' ? NOT_LISTED : notDone(taken.failure)
    const second = await deps.discovery.current(access, ref)
    if ('failure' in second) return notDone(second.failure)
    view = second.ok
  }
  if (view.kind === 'not-acquired' || isStale(view)) return NOT_LISTED
  return view.actions.find(each => each.name === action) ?? refused('no-such-action')
}

const wordsOf = (content: readonly DeliveredContent[]): string =>
  content
    .flatMap(item => (item.kind === 'block' && item.block.kind === 'text' ? [item.block.text] : []))
    .join('\n')

const plain = (value: JsonValue): PortData => JSON.parse(writeJsonText(value)) as PortData

const within = (answer: PortAnswer, maxBytes: number): PortAnswer =>
  Buffer.byteLength(JSON.stringify(answer)) > maxBytes ? refused('too-large') : answer

function answered(
  { content, structured }: Extract<CallOutcome, { kind: 'complete' }>,
  maxBytes: number,
): PortAnswer {
  const value = {
    text: wordsOf(content),
    structured: structured === undefined ? null : plain(structured),
  }
  return within({ outcome: 'done', value }, maxBytes)
}

function told(
  deps: LookDeps,
  access: Access<unknown>,
  ref: EndpointRef,
  outcome: CallOutcome,
): PortAnswer {
  switch (outcome.kind) {
    case 'complete':
      return answered(outcome, deps.maxBytes)
    case 'toolError':
      return within(peerRefused(wordsOf(outcome.content)), deps.maxBytes)
    case 'protocolError':
      return outcome.fault.kind === 'peer-error'
        ? within(peerRefused(outcome.fault.message, outcome.fault.code), deps.maxBytes)
        : unavailable('the endpoint answered something that could not be read')
    case 'task': {
      const { taskId, issuedAt } = outcome
      void deps.invoker.cancelTask(access, { ref, taskId, issuedAt }).catch(() => undefined)
      return refused('not-answered-at-once')
    }
    case 'inputRequired':
      return refused('not-answered-at-once')
    case 'unknown':
      return UNKNOWN
  }
}

/** Holds back the same question asked again within `everyMs`; what is older is forgotten. */
function spacing(everyMs: number, now: () => number) {
  const last = new Map<string, number>()
  return (question: string): number => {
    const at = now()
    for (const [each, when] of last) if (at - when >= everyMs) last.delete(each)
    const before = last.get(question)
    if (before !== undefined) return before + everyMs - at
    last.set(question, at)
    return 0
  }
}

type Question = Readonly<{ endpoint: string; action: string; arguments?: PortData }>

/** The port `mcp`: the code of a plugin asks an endpoint this plugin brings, by an action that only looks. */
export function lookPort(deps: LookDeps): PortFactory<PortCaller> {
  const heldBack = spacing(deps.everyMs, deps.now ?? Date.now)

  async function look(caller: PortCaller, input: PortData): Promise<PortAnswer> {
    const { endpoint, action, arguments: given = {} } = input as Question
    const tenant = tenantCodec.parse(caller.tenant)
    if (!tenant.ok) return unavailable('the tenant is not one MCP knows')
    const held = await deps.held(tenant.value, caller.plugin)
    if ('failure' in held) return unavailable('the plugin could not be read now')
    const holding = placedHolding({
      plugin: caller.plugin,
      ...(held.ok === 'absent' ? {} : { held: held.ok }),
      key: endpoint,
    })
    if (!isEndpointName(endpoint) || !isEndpointHolding(holding)) return refused('not-yours')
    const ref: EndpointRef = { name: endpoint, holding }
    const access = { principal: caller.principal, tenant: tenant.value }

    const through = await gateToLook(deps, access, ref, action)
    if (isAnswer(through)) return through
    const item = memberItemId(MCP_CATEGORY, endpoint, through.gate)
    const level = await deps.level(tenant.value, caller.plugin, item)
    if (level !== 'auto') return LEVELS[level]
    const args = readJsonText(JSON.stringify(given), WIRE_LIMITS)
    if (args.kind !== 'ok') return unavailable('the arguments could not be written')
    const againMs = heldBack(canonicalDigest([caller.tenant, holding, action, given]))
    if (againMs > 0) return refused('too-soon', `wait ${againMs} ms`)

    const signal = AbortSignal.timeout(deps.timeoutMs)
    const known = await actionOf(deps, access, ref, action, signal)
    if (isAnswer(known)) return known
    const levelBySending = await deps.level(tenant.value, caller.plugin, item)
    if (levelBySending !== 'auto') return LEVELS[levelBySending]
    const result = await deps.invoker.invoke(access, {
      ref,
      action: action as ActionName,
      args: args.value,
      expectedDefinition: known.definitionDigest,
      correlationKey: `look-${randomUUID()}` as CorrelationKey,
      signal,
      connectBound: deps.connectBound,
    })
    return result.kind === 'not-sent'
      ? notDone(result.reason)
      : told(deps, access, ref, result.outcome)
  }
  return caller => ({ look: input => look(caller, input) })
}

const ANSWERS = [
  'done with { text, structured }: the words of the endpoint as they are, and its structured content or null;',
  'refused with not-yours (this plugin brings no endpoint of that key), not-a-look (no gate of the endpoint names the action, or that gate has a ceiling),',
  'asks-person (the person has not set that permission to automatic, and nobody can be asked here), denied, too-soon: wait <n> ms, no-such-action,',
  'needs-person: <what a person does>, peer-refused: (code <n>) <its words>, with the code when it gave one, not-answered-at-once or too-large;',
  'unavailable; unknown when no answer came, and it is not sent again',
].join(' ')

export const lookPortEntry = (deps: LookDeps) => ({
  point: PORTS_POINT,
  key: LOOK_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${LOOK_PORT}@mcp`,
  item: {
    make: lookPort(deps),
    methods: {
      look: {
        takes: {
          kind: 'object',
          fields: {
            endpoint: {
              shape: { kind: 'text' },
              says: 'the key of a member this plugin has on mcp.endpoints',
            },
            action: {
              shape: { kind: 'text' },
              says: 'one that a gate of that endpoint names, a gate without a ceiling',
            },
            arguments: {
              shape: { kind: 'record', value: { kind: 'json' } },
              optional: true,
              says: 'what the action takes',
            },
          },
        },
        says: 'asks once, for the person who calls; the same question goes out again only after a few seconds',
        answers: ANSWERS,
      },
    },
    example:
      '{"port": "mcp", "method": "look", "input": {"endpoint": "shop", "action": "order-state", "arguments": {"order": "7"}}}',
  } satisfies PortItem,
})
