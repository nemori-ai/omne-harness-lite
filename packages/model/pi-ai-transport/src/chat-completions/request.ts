// Derived from pi 1.0.0, commit a13d35a742c6ef8462812a28fbe1d8c8b7431c32 (buildParams; the source
// file is named in provenance.json). Copyright (c) 2025 Mario Zechner. MIT: ../../LICENSE.pi.
// See provenance.json.
import type { ImageIntake } from '../media.ts'
import {
  mediaPlanned,
  mediaRead,
  nativeParsing,
  type MediaView,
  type OmittedBlocks,
} from '../media.ts'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import {
  type Adoption,
  type ReasoningEffort,
  type AssembledContent,
  type LlmModelRequest,
  type MeterRepresentation,
  type ModelProfile,
  type Parameter,
  type ParameterAdoption,
  type ReplayDeclaration,
  type Supplier,
  type TransportFailure,
  type MediaReaderBinding,
} from '@omne-harness/model-contract'
import type { ProviderDiagnostic, TransportDispatch } from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type { CarriedState, PiMaterializedMedia } from '../family.ts'
import { gatewayMembers } from './gateway.ts'
import { bool, list, object, text } from './json.ts'
import { planParameters } from './parameters.ts'
import {
  appliedFor,
  carriedStates,
  materialize,
  represented,
  profileDeclaration,
  wiredParams,
  type Materialized,
} from '../engine-request.ts'
import {
  cacheTarget,
  messagesJson,
  project,
  turnOf,
  wordsOfSystem,
  type Projection,
} from './projection.ts'
import type {
  ChatCompletionsRecord,
  FamilyMeter,
  GatewayParam,
  ProjectedRequest,
  VendorHooks,
} from './vocabulary.ts'

export type RequestContext = Readonly<{
  bindingEfforts?: readonly ReasoningEffort[] | undefined
  images: ImageIntake
  record: ChatCompletionsRecord
  hooks: VendorHooks
  meter: FamilyMeter
  supplier: Supplier
  adapter: Adoption
  reader: MediaReaderBinding | null
}>

function diagnosticsOf(projection: Projection): readonly ProviderDiagnostic[] {
  return projection.diagnostics.map(item => ({
    kind: 'replay-omitted',
    message: item.message,
    scope: item.scope,
    format: item.format,
    omittedParts: item.omittedParts,
    reason: item.reason,
  }))
}

function gatewayParams(
  context: RequestContext,
  applied: readonly Parameter[],
): Outcome<readonly GatewayParam[], TransportFailure> {
  const params = wiredParams(context, applied)
  return 'ok' in params ? { ok: [...params.ok, ...context.record.wire.fixed] } : params
}

const TOLD =
  'This reply is read as data. Call tools first if you need them. When you reply without calling one, reply with one JSON value of this JSON Schema and nothing else, no code fence:'

type Written = Readonly<{
  projection: Projection
  members: Readonly<Record<string, JsonValue>>
}>

// An output schema is a field, unless a tool may be called: most upstreams then hold every reply to it from the first
// token, so no tool is called, or refuse the request. It is told in the last message instead.
function writtenOf(
  { record }: RequestContext,
  projection: Projection,
  params: readonly GatewayParam[],
): Written {
  const schema = params.find(param => param.field === 'response_format')?.value
  const mayCall = projection.declared.length > 0 && projection.choice !== 'none'
  if (schema === undefined || !mayCall) return { projection, members: gatewayMembers(params) }
  const told = wordsOfSystem(`${TOLD}\n${writeJsonText(schema)}`, record.wire)
  const rest = params.filter(param => param.field !== 'response_format')
  return {
    projection: { ...projection, messages: [...projection.messages, told] },
    members: gatewayMembers(rest),
  }
}

function bodyOf(
  context: RequestContext,
  { projection, members }: Written,
  plugins: JsonValue | undefined,
): Outcome<JsonValue, TransportFailure> {
  const { record } = context
  let target = null
  if (record.wire.cache.kind === 'explicit') {
    target = cacheTarget(projection.messages)
    if (target === null)
      return {
        failure: { kind: 'unsupported', field: 'no-cache-target', adapter: context.adapter },
      }
  }
  return {
    ok: object({
      ...members,
      model: text(record.route.model),
      provider: object({
        order: list(record.serving.order.map(text)),
        allow_fallbacks: bool(false),
        require_parameters: bool(true),
      }),
      stream: bool(true),
      messages: messagesJson(projection.messages, record.wire, target),
      tools: projection.tools.length > 0 ? list(projection.tools) : undefined,
      tool_choice: projection.toolChoice,
      plugins,
    }),
  }
}

function viewOf(projection: Projection, applied: readonly Parameter[]): ProjectedRequest {
  return {
    instruction: projection.instruction,
    turns: projection.messages.flatMap(message => turnOf(message) ?? []),
    tools: projection.declared,
    toolChoice: projection.choice,
    applied,
  }
}

type RepresentInput = Readonly<{
  projection: Projection
  applied: readonly Parameter[]
  representation: Adoption
  media: MediaView
}>
function shown(context: RequestContext, input: RepresentInput) {
  const params = gatewayParams(context, input.applied)
  if (!('ok' in params)) return params
  const written = writtenOf(context, input.projection, params.ok)
  const body = bodyOf(context, written, nativeParsing(input.media))
  if (!('ok' in body)) return body
  const { representation, media } = input
  const view = viewOf(written.projection, input.applied)
  return { ok: { body: body.ok, view, representation, media } }
}

type PlanInput = Readonly<{
  profile: ModelProfile<'llm'>
  supplier: Supplier
  assembled: AssembledContent
}>

export function requestParameters(
  context: RequestContext,
  input: PlanInput,
): Outcome<readonly ParameterAdoption[], TransportFailure> {
  const planned = declaredParameters(context, input)
  return 'ok' in planned ? { ok: planned.ok.parameters } : planned
}

function declaredParameters(context: RequestContext, input: PlanInput) {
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

export function planRequest(
  context: RequestContext,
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
  const projection = project({
    ...context,
    system: assembled.system,
    messages: assembled.messages,
    tools: assembled.tools,
    toolChoice: assembled.toolChoice,
    declaration,
    replayOff: assembled.replay === 'off',
    unaccepted: new Set(),
    media,
  })
  if (!('ok' in projection)) return projection
  const applied = parameters.map(adoption => adoption.applied)
  const checked = context.hooks.check({
    applied,
    messages: assembled.messages,
    treatments: projection.ok.treatments,
  })
  if (!('ok' in checked)) return checked
  const request = shown(context, {
    projection: projection.ok,
    applied,
    representation: assembled.representation,
    media,
  })
  if (!('ok' in request)) return request
  const encoded = represented(context, request.ok)
  if (!('ok' in encoded)) return encoded
  return { ok: { parameters, representation: encoded.ok.representation } }
}

export function encodeRequest(
  context: RequestContext,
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
  const projection = project({
    ...context,
    system: request.system,
    messages: request.messages,
    tools: request.tools,
    toolChoice: request.toolChoice,
    declaration: input.declaration,
    replayOff: request.replay === 'off',
    unaccepted: new Set(input.unaccepted),
    media,
  })
  if (!('ok' in projection)) return projection
  const applied = appliedFor(context, request)
  const checked = context.hooks.check({
    applied,
    messages: request.messages,
    treatments: projection.ok.treatments,
  })
  if (!('ok' in checked)) return checked
  const sent = shown(context, {
    projection: projection.ok,
    applied,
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
      diagnostics: diagnosticsOf(projection.ok),
      replayPrefix: projection.ok.replayPrefix,
      carried: carriedStates(projection.ok.treatments),
    },
  }
}
