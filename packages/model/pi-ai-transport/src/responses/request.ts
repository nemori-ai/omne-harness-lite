import {
  mediaPlanned,
  mediaRead,
  nativeParsing,
  type MediaView,
  type OmittedBlocks,
} from '../media.ts'
import { sealJson, type JsonValue } from '@omne-harness/json-text'
import type {
  Adoption,
  AssembledContent,
  LlmModelRequest,
  MediaReaderBinding,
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
import type { CarriedState, PiMaterializedMedia } from '../family.ts'
import { OUTPUT_NAME } from '../chat-completions/gateway.ts'
import { bool, finite, lexeme, list, object, text } from '../chat-completions/json.ts'
import { planParameters } from '../chat-completions/parameters.ts'
import {
  appliedFor,
  carriedStates,
  materialize,
  represented,
  profileDeclaration,
  wiredParams,
  type EngineBinding,
  type Materialized,
} from '../engine-request.ts'
import type { GatewayParam, ProjectedRequest } from '../chat-completions/vocabulary.ts'
import { projectResponses, type ResponsesItem, type ResponsesProjection } from './projection.ts'
import type { ResponsesRecord } from './vocabulary.ts'

export type ResponsesContext = EngineBinding &
  Readonly<{ record: ResponsesRecord; reader: MediaReaderBinding | null }>

type Members = Record<string, JsonValue | undefined>

/** The members the parameters write; a field the interface has no member for is refused. */
function parameterMembers(
  context: ResponsesContext,
  params: readonly GatewayParam[],
): Outcome<Members, TransportFailure> {
  const members: Members = {}
  const reasoning: Members = {}
  if (context.record.wire.reasoning.summary !== null)
    reasoning['summary'] = text(context.record.wire.reasoning.summary)
  for (const param of params)
    switch (param.field) {
      case 'max_tokens':
        members['max_output_tokens'] = lexeme(param.value)
        continue
      case 'stop':
        members['stop'] = list(param.value.map(text))
        continue
      case 'temperature':
      case 'top_p':
      case 'frequency_penalty':
      case 'presence_penalty':
        members[param.field] = finite(param.value)
        continue
      case 'reasoning.effort':
        reasoning['effort'] = text(param.value)
        continue
      case 'response_format':
        members['text'] = object({
          format: object({
            type: text('json_schema'),
            name: text(OUTPUT_NAME),
            strict: bool(true),
            schema: param.value,
          }),
        })
        continue
      default:
        return { failure: { kind: 'unsupported', field: param.field, adapter: context.adapter } }
    }
  if (Object.keys(reasoning).length > 0) members['reasoning'] = object(reasoning)
  return { ok: members }
}

const wireItems = new WeakMap<ResponsesItem, JsonValue>()

function itemJson(item: ResponsesItem): JsonValue {
  const known = wireItems.get(item)
  if (known !== undefined) return known
  const json = sealJson(
    item.kind === 'item'
      ? item.json
      : object({ ...item.members, type: text('message'), content: list(item.content) }),
  )
  wireItems.set(item, json)
  return json
}

// The key names what stays the same over a session: the system prompt and the tool declarations,
// as the digests of the request prefix give them.
function cacheKey(prefix: string): string {
  const digest = (label: string): string => {
    const part = prefix.split('.').find(item => item.startsWith(`${label}:`))
    if (part === undefined) throw new Error(`the request prefix has no ${label} part`)
    return part.slice(label.length + 1)
  }
  return `${digest('s')}${digest('t')}`
}

function cacheMembers(context: ResponsesContext, projection: ResponsesProjection): Members {
  if (context.record.wire.cache.kind === 'none') return {}
  return { prompt_cache_key: text(cacheKey(projection.replayPrefix)) }
}

function bodyOf(
  context: ResponsesContext,
  projection: ResponsesProjection,
  params: readonly GatewayParam[],
  plugins: JsonValue | undefined,
): Outcome<JsonValue, TransportFailure> {
  const { record } = context
  const members = parameterMembers(context, params)
  if (!('ok' in members)) return members
  // This interface has no mark that is read again: a record that asks for marks cannot be written on it.
  if (record.wire.cache.kind === 'explicit')
    return { failure: { kind: 'unsupported', field: 'cache-marks', adapter: context.adapter } }
  return {
    ok: object({
      model: text(record.route.model),
      provider:
        record.serving === null
          ? undefined
          : object({
              order: list(record.serving.order.map(text)),
              allow_fallbacks: bool(false),
            }),
      stream: bool(true),
      store: bool(false),
      include: list([text('reasoning.encrypted_content')]),
      ...members.ok,
      ...cacheMembers(context, projection),
      instructions: projection.instructions === null ? undefined : text(projection.instructions),
      input: list(projection.items.map(itemJson)),
      tools: projection.tools.length > 0 ? list(projection.tools) : undefined,
      tool_choice: projection.toolChoice,
      plugins,
    }),
  }
}

function viewOf(projection: ResponsesProjection, applied: readonly Parameter[]): ProjectedRequest {
  return {
    instruction: projection.instruction,
    turns: projection.view,
    tools: projection.declared,
    toolChoice: projection.choice,
    applied,
  }
}

function shown(
  context: ResponsesContext,
  input: Readonly<{
    projection: ResponsesProjection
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
  assembled: AssembledContent
  unfinished?: true
}>

export function responsesParameters(
  context: ResponsesContext,
  input: PlanInput,
): Outcome<readonly ParameterAdoption[], TransportFailure> {
  const planned = declaredParameters(context, input)
  return 'ok' in planned ? { ok: planned.ok.parameters } : planned
}

function declaredParameters(context: ResponsesContext, input: PlanInput) {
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

export function planResponses(
  context: ResponsesContext,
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
  const projection = projectResponses({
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
  })
  if (!('ok' in request)) return request
  const encoded = represented(context, request.ok)
  if (!('ok' in encoded)) return encoded
  return { ok: { parameters, representation: encoded.ok.representation } }
}

export function encodeResponses(
  context: ResponsesContext,
  input: Readonly<{
    request: LlmModelRequest
    media: readonly PiMaterializedMedia[]
    declaration: ReplayDeclaration
    unaccepted: TransportDispatch['unaccepted']
    omitted?: OmittedBlocks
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
  const projection = projectResponses({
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
      systemMessages: projection.ok.systemMessages,
      diagnostics: projection.ok.diagnostics.map(item => ({
        kind: 'replay-omitted',
        message: item.message,
        scope: item.scope,
        format: item.format,
        omittedParts: item.omittedParts,
        reason: item.reason,
      })),
      replayPrefix: projection.ok.replayPrefix,
      carried: carriedStates(projection.ok.treatments),
    },
  }
}
