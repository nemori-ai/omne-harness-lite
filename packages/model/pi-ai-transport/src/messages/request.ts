import {
  mediaPlanned,
  mediaRead,
  nativeParsing,
  type MediaView,
  type OmittedBlocks,
} from '../media.ts'
import type { JsonValue } from '@omne-harness/json-text'
import type {
  Adoption,
  AssembledModelInput,
  LlmModelRequest,
  MeterRepresentation,
  ModelProfile,
  Parameter,
  ParameterAdoption,
  ReplayDeclaration,
  Supplier,
  TransportFailure,
} from '@omne-harness/model-contract'
import type { ProviderDiagnostic, TransportDispatch } from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type { PiMaterializedMedia } from '../family.ts'
import { bool, finite, lexeme, list, object, text } from '../chat-completions/json.ts'
import { planParameters } from '../chat-completions/parameters.ts'
import {
  appliedFor,
  carriesReplay,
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

export type MessagesContext = EngineBinding & Readonly<{ record: MessagesRecord }>

type Members = Record<string, JsonValue | undefined>

/** The members the parameters write; a field the interface has no member for is refused. */
function parameterMembers(
  context: MessagesContext,
  params: readonly GatewayParam[],
): Outcome<Members, TransportFailure> {
  const outputLimit = context.record.parameters['max-output-tokens']
  if (outputLimit.support === 'unsupported')
    return { failure: { kind: 'unsupported', field: 'max_tokens', adapter: context.adapter } }
  const members: Members = { max_tokens: lexeme(outputLimit.accept.max) }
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
        members['max_tokens'] = lexeme(param.value)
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
type CacheMark = Readonly<{ turn: number; part: number; ttl: Ttl }>

// Measured through the gateway on 2026-12-07: a mark read the entry 21 parts before it, not 22.
const MARK_REACH = 15

/** In the turns: the end of this request, and the end of the one before it when a mark does not reach that far. */
function cacheMarks(turns: readonly MessagesTurn[], ttl: Ttl): readonly CacheMark[] {
  const answered = turns.findLastIndex(turn => turn.role === 'assistant')
  const asked = turns.findLastIndex((turn, index) => index < answered && turn.role === 'user')
  const added = turns.slice(asked + 1).reduce((sum, turn) => sum + turn.content.length, 0)
  const ends = added > MARK_REACH ? [asked, turns.length - 1] : [turns.length - 1]
  // The cache is an optimisation: a turn with nothing to mark goes out unmarked.
  return ends.flatMap(turn => {
    const part = (turns[turn]?.content.length ?? 0) - 1
    return part < 0 ? [] : [{ turn, part, ttl }]
  })
}

function marked(part: JsonValue, ttl: Ttl): JsonValue {
  if (part.kind !== 'object') throw new Error('a content part is an object')
  const members = Object.fromEntries(part.entries.map(entry => [entry.key, entry.value]))
  return object({ ...members, cache_control: object({ type: text('ephemeral'), ttl: text(ttl) }) })
}

/** The tools and the system are the same in every conversation of one definition: their end is the last system block. */
function systemJson(system: readonly JsonValue[], ttl: Ttl | null): JsonValue | undefined {
  const last = system.at(-1)
  if (last === undefined) return undefined
  return list(ttl === null ? system : [...system.slice(0, -1), marked(last, ttl)])
}

function turnsJson(turns: readonly MessagesTurn[], marks: readonly CacheMark[]): JsonValue {
  const markAt = (turn: number, part: number): CacheMark | undefined =>
    marks.find(mark => mark.turn === turn && mark.part === part)
  return list(
    turns.map((turn, index) =>
      object({
        role: text(turn.role),
        content: list(
          turn.content.map((part, at) => {
            const mark = markAt(index, at)
            return mark === undefined ? part : marked(part, mark.ttl)
          }),
        ),
      }),
    ),
  )
}

function bodyOf(
  context: MessagesContext,
  projection: MessagesProjection,
  params: readonly GatewayParam[],
  plugins: JsonValue | undefined,
): Outcome<JsonValue, TransportFailure> {
  const { record } = context
  const members = parameterMembers(context, params)
  if (!('ok' in members)) return members
  const { cache } = record.wire
  const ttl = cache.kind === 'explicit' ? cache.ttl : null
  return {
    ok: object({
      model: text(record.route.model),
      provider: object({
        order: list(record.serving.order.map(text)),
        allow_fallbacks: bool(false),
      }),
      stream: bool(true),
      ...members.ok,
      system: systemJson(projection.system, ttl),
      messages: turnsJson(projection.turns, ttl === null ? [] : cacheMarks(projection.turns, ttl)),
      tools: projection.tools.length > 0 ? list(projection.tools) : undefined,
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
  }>,
) {
  const params = wiredParams(context, input.applied)
  if (!('ok' in params)) return params
  const body = bodyOf(context, input.projection, params.ok, nativeParsing(input.media))
  if (!('ok' in body)) return body
  const { representation, media } = input
  const view = viewOf(input.projection, input.applied)
  return { ok: { body: body.ok, view, representation, media } }
}

type PlanInput = Readonly<{
  profile: ModelProfile<'llm'>
  supplier: Supplier
  assembled: AssembledModelInput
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
    resent: new Set(),
    media,
  })
  if (!('ok' in projection)) return projection
  const request = shown(context, {
    projection: projection.ok,
    applied: parameters.map(adoption => adoption.applied),
    representation: assembled.representation,
    media,
  })
  if (!('ok' in request)) return request
  const encoded = represented(context, request.ok)
  if (!('ok' in encoded)) return encoded
  return { ok: { parameters, representation: encoded.ok.representation } }
}

export function encodeMessages(
  context: MessagesContext,
  input: Readonly<{
    request: LlmModelRequest
    media: readonly PiMaterializedMedia[]
    declaration: ReplayDeclaration
    resent: TransportDispatch['resent']
    omitted?: OmittedBlocks
  }>,
): Outcome<
  Readonly<{
    body: JsonValue
    representation: Materialized
    diagnostics: readonly ProviderDiagnostic[]
    replayPrefix: string
    replayCarried: boolean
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
    resent: new Set(input.resent),
    media,
  })
  if (!('ok' in projection)) return projection
  const sent = shown(context, {
    projection: projection.ok,
    applied: appliedFor(context, request),
    representation: request.representation,
    media,
  })
  if (!('ok' in sent)) return sent
  const encoded = materialize(context, sent.ok)
  if (!('ok' in encoded)) return encoded
  return {
    ok: {
      ...encoded.ok,
      diagnostics: projection.ok.diagnostics.map(item => ({
        kind: 'replay-omitted',
        message: item.message,
        scope: item.scope,
        format: item.format,
        omittedParts: item.omittedParts,
        reason: item.reason,
      })),
      replayPrefix: projection.ok.replayPrefix,
      replayCarried: carriesReplay(projection.ok.treatments),
    },
  }
}
