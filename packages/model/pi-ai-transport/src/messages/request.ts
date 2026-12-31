import {
  mediaPlanned,
  mediaRead,
  nativeParsing,
  type MediaView,
  type OmittedBlocks,
} from '../media.ts'
import { isSealedJson, sealJson, type JsonValue } from '@omne-harness/json-text'
import type {
  Adoption,
  AssembledContent,
  LlmModelRequest,
  MeterRepresentation,
  ModelProfile,
  Parameter,
  ParameterAdoption,
  ReplayDeclaration,
  Supplier,
  TransportFailure,
  MediaReaderBinding,
} from '@omne-harness/model-contract'
import type { ProviderDiagnostic, TransportDispatch } from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type { CarriedState, PiMaterializedMedia } from '../family.ts'
import { bool, finite, lexeme, list, object, text } from '../chat-completions/json.ts'
import { planParameters } from '../chat-completions/parameters.ts'
import {
  appliedFor,
  materialize,
  represented,
  profileDeclaration,
  wiredParams,
  type EngineBinding,
  type Materialized,
} from '../engine-request.ts'
import type { GatewayParam, ProjectedRequest } from '../chat-completions/vocabulary.ts'
import { projectMessages, type MessagesProjection, type MessagesTurn } from './projection.ts'
import type { MessagesRecord } from './vocabulary.ts'
import { cacheMarks, type MarkBelief, type MarkLayout } from './marks.ts'
import { wireBlocks, type ContinuedMarks } from '../wire-prefix.ts'

export type MessagesContext = EngineBinding &
  Readonly<{ record: MessagesRecord; reader: MediaReaderBinding | null }>

type Members = Record<string, JsonValue | undefined>

/** The members the parameters write; a field the interface has no member for is refused. */
function parameterMembers(
  context: MessagesContext,
  params: readonly GatewayParam[],
  keepAlive: true | undefined,
): Outcome<Members, TransportFailure> {
  const outputLimit = context.record.parameters['max-output-tokens']
  if (outputLimit.support === 'unsupported')
    return { failure: { kind: 'unsupported', field: 'max_tokens', adapter: context.adapter } }
  const least = context.record.wire.keepAliveOutputTokens
  if (keepAlive === true && least === undefined)
    return { failure: { kind: 'unsupported', field: 'keep_alive', adapter: context.adapter } }
  const members: Members = {
    max_tokens: lexeme(keepAlive === true && least !== undefined ? least : outputLimit.accept.max),
  }
  const thinking = context.record.wire.thinking
  const adaptive: Members = { type: text('adaptive') }
  if (thinking.display !== null) adaptive['display'] = text(thinking.display)
  if (context.record.replay.binding === 'prefix')
    adaptive['block_binding'] = object({ prefix_mismatch_behavior: text('drop_block') })
  members['thinking'] = object(adaptive)
  const output: Members = {}
  for (const param of params)
    switch (param.field) {
      case 'max_tokens':
        if (keepAlive !== true) members['max_tokens'] = lexeme(param.value)
        continue
      case 'stop':
        members['stop_sequences'] = list(param.value.map(text))
        continue
      case 'temperature':
      case 'top_p':
        members[param.field] = finite(param.value)
        continue
      case 'reasoning.effort':
        output['effort'] = text(param.value)
        continue
      case 'response_format':
        output['format'] = object({ type: text('json_schema'), schema: param.value })
        continue
      default:
        return { failure: { kind: 'unsupported', field: param.field, adapter: context.adapter } }
    }
  if (Object.keys(output).length > 0) members['output_config'] = object(output)
  return { ok: members }
}

type Ttl = '5m' | '1h'

function marked(part: JsonValue, ttl: Ttl): JsonValue {
  if (part.kind !== 'object') throw new Error('a content part is an object')
  const members = Object.fromEntries(part.entries.map(entry => [entry.key, entry.value]))
  return object({ ...members, cache_control: object({ type: text('ephemeral'), ttl: text(ttl) }) })
}

export function markLayout(projection: MessagesProjection): MarkLayout {
  return {
    tools: projection.tools.length,
    system: projection.system.length,
    turns: projection.turns.map(turn => ({ role: turn.role, parts: turn.content.length })),
  }
}

const wireTurns = new WeakMap<JsonValue, Readonly<{ of: MessagesTurn; json: JsonValue }>>()

/** The turn as the request writes it, kept with its first part while its parts are the same ones that never change. */
function turnJson(turn: MessagesTurn): JsonValue {
  const { role, content } = turn
  const [first] = content
  const known = first && wireTurns.get(first)
  const isSame =
    known?.of.role === role &&
    known.of.content.length === content.length &&
    known.of.content.every((part, at) => part === content[at])
  if (isSame) return known.json
  const json = object({ role: text(role), content: list(content) })
  if (first !== undefined && content.every(isSealedJson))
    wireTurns.set(first, { of: turn, json: sealJson(json) })
  return json
}

/** The body parts in wire order, each marked when its position, counted from the first tool, is one to mark. */
function markedParts(
  projection: MessagesProjection,
  positions: ReadonlySet<number>,
  ttl: Ttl | null,
) {
  let at = 0
  const mark = (part: JsonValue): JsonValue => {
    at += 1
    return ttl !== null && positions.has(at) ? marked(part, ttl) : part
  }
  const tools = projection.tools.map(mark)
  const system = projection.system.map(mark)
  const turns = projection.turns.map(turn => {
    const content = turn.content.map(mark)
    const isMarked = content.some((part, index) => part !== turn.content[index])
    return isMarked ? object({ role: text(turn.role), content: list(content) }) : turnJson(turn)
  })
  return { tools, system, turns }
}

function bodyOf(
  context: MessagesContext,
  projection: MessagesProjection,
  params: readonly GatewayParam[],
  plugins: JsonValue | undefined,
  positions: ReadonlySet<number>,
  keepAlive: true | undefined,
): Outcome<JsonValue, TransportFailure> {
  const { record } = context
  const members = parameterMembers(context, params, keepAlive)
  if (!('ok' in members)) return members
  const { cache } = record.wire
  const parts = markedParts(projection, positions, cache.kind === 'explicit' ? cache.ttl : null)
  return {
    ok: object({
      model: text(record.route.model),
      provider: object({
        order: list(record.serving.order.map(text)),
        allow_fallbacks: bool(false),
      }),
      stream: bool(true),
      ...members.ok,
      system: parts.system.length > 0 ? list(parts.system) : undefined,
      messages: list(parts.turns),
      tools: parts.tools.length > 0 ? list(parts.tools) : undefined,
      tool_choice: projection.toolChoice,
      plugins,
    }),
  }
}

function viewOf(projection: MessagesProjection, applied: readonly Parameter[]): ProjectedRequest {
  return {
    instruction: projection.instruction,
    turns: projection.view,
    tools: projection.declared,
    toolChoice: projection.choice,
    applied,
  }
}

function shown(
  context: MessagesContext,
  input: Readonly<{
    projection: MessagesProjection
    applied: readonly Parameter[]
    representation: Adoption
    media: MediaView
    marks: readonly number[]
    keepAlive?: true
  }>,
) {
  const params = wiredParams(context, input.applied)
  if (!('ok' in params)) return params
  const plugins = nativeParsing(input.media)
  const body = bodyOf(
    context,
    input.projection,
    params.ok,
    plugins,
    new Set(input.marks),
    input.keepAlive,
  )
  if (!('ok' in body)) return body
  const { representation, media } = input
  const view = viewOf(input.projection, input.applied)
  return { ok: { body: body.ok, view, representation, media } }
}

type PlanInput = Readonly<{
  profile: ModelProfile<'llm'>
  supplier: Supplier
  assembled: AssembledContent
  unfinished?: true
}>

export function messagesParameters(
  context: MessagesContext,
  input: PlanInput,
): Outcome<readonly ParameterAdoption[], TransportFailure> {
  const planned = declaredParameters(context, input)
  return 'ok' in planned ? { ok: planned.ok.parameters } : planned
}

function declaredParameters(context: MessagesContext, input: PlanInput) {
  const { profile, supplier, assembled } = input
  const declaration = profileDeclaration(context, profile, supplier)
  if (!('ok' in declaration)) return declaration
  const parameters = planParameters({
    record: context.record,
    adapter: context.adapter,
    bindingEfforts: context.bindingEfforts,
    reasoningEfforts: profile.definition.reasoningEfforts,
    outputLimit: profile.definition.context.output.provided,
    requested: assembled.parameters,
    supplier: context.adapter,
    source: assembled.source,
  })
  return 'ok' in parameters
    ? { ok: { declaration: declaration.ok, parameters: parameters.ok } }
    : parameters
}

export function planMessages(
  context: MessagesContext,
  input: PlanInput,
): Outcome<
  Readonly<{ parameters: readonly ParameterAdoption[]; representation: MeterRepresentation }>,
  TransportFailure
> {
  const { assembled } = input
  const declared = declaredParameters(context, input)
  if (!('ok' in declared)) return declared
  const { declaration, parameters } = declared.ok
  const media = mediaPlanned(assembled, context.images)
  const projection = projectMessages({
    record: context.record,
    adapter: context.adapter,
    declaration,
    system: assembled.system,
    messages: assembled.messages,
    tools: assembled.tools,
    toolChoice: assembled.toolChoice,
    replayOff: assembled.replay === 'off',
    unaccepted: new Set(),
    media,
    reader: context.reader,
    unfinished: input.unfinished === true,
  })
  if (!('ok' in projection)) return projection
  const request = shown(context, {
    projection: projection.ok,
    applied: parameters.map(adoption => adoption.applied),
    representation: assembled.representation,
    media,
    marks: cacheMarks(markLayout(projection.ok), null, 'expected'),
  })
  if (!('ok' in request)) return request
  const encoded = represented(context, request.ok)
  if (!('ok' in encoded)) return encoded
  return { ok: { parameters, representation: encoded.ok.representation } }
}

/** The marks of the request continued that are live and that this request still begins with. */
function beliefOf(body: JsonValue, continued: ContinuedMarks | undefined): MarkBelief | null {
  if (continued === undefined) return null
  const wire = wireBlocks(body, 0)
  if (wire === null) return null
  const { prefix, live } = continued
  return {
    extends: wire.digestAt(prefix.blocks) === prefix.whole,
    held: live.filter(mark => wire.digestAt(mark.at) === mark.digest).map(mark => mark.at),
  }
}

export function encodeMessages(
  context: MessagesContext,
  input: Readonly<{
    request: LlmModelRequest
    media: readonly PiMaterializedMedia[]
    declaration: ReplayDeclaration
    unaccepted: TransportDispatch['unaccepted']
    omitted?: OmittedBlocks
    continued?: ContinuedMarks
    keepAlive?: true
  }>,
): Outcome<
  Readonly<{
    body: JsonValue
    systemMessages: number
    representation: Materialized
    diagnostics: readonly ProviderDiagnostic[]
    replayPrefix: string
    carried: readonly CarriedState[]
  }>,
  TransportFailure
> {
  const { request } = input
  const media = mediaRead(input.media, input.omitted)
  const projection = projectMessages({
    record: context.record,
    adapter: context.adapter,
    declaration: input.declaration,
    system: request.system,
    messages: request.messages,
    tools: request.tools,
    toolChoice: request.toolChoice,
    replayOff: request.replay === 'off',
    unaccepted: new Set(input.unaccepted),
    media,
    reader: context.reader,
  })
  if (!('ok' in projection)) return projection
  const common = {
    projection: projection.ok,
    applied: appliedFor(context, request),
    representation: request.representation,
    media,
    ...(input.keepAlive === undefined ? {} : { keepAlive: input.keepAlive }),
  }
  const bare = shown(context, { ...common, marks: [] })
  if (!('ok' in bare)) return bare
  const belief = beliefOf(bare.ok.body, input.continued)
  const followUp = input.keepAlive === true ? 'none' : (request.chain?.followUp ?? 'expected')
  const marks = cacheMarks(markLayout(projection.ok), belief, followUp)
  const sent = marks.length === 0 ? bare : shown(context, { ...common, marks })
  if (!('ok' in sent)) return sent
  const encoded = materialize(context, sent.ok)
  if (!('ok' in encoded)) return encoded
  return {
    ok: {
      ...encoded.ok,
      systemMessages: 0,
      diagnostics: projection.ok.diagnostics.map(item => ({
        kind: 'replay-omitted',
        message: item.message,
        scope: item.scope,
        format: item.format,
        omittedParts: item.omittedParts,
        reason: item.reason,
      })),
      replayPrefix: projection.ok.replayPrefix,
      carried: projection.ok.carried,
    },
  }
}
