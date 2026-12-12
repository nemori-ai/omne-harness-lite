import type { ContentReference } from '@omne-harness/content-block'
import { keptOf } from '../cache-mode.ts'
import { wireLimits } from '../media.ts'
import { isVideoReference, videoTable } from './video.ts'
import type {
  Adoption,
  LlmModelRequest,
  ReasoningEffortMapping,
  Supplier,
} from '@omne-harness/model-contract'
import type { RouteAccounting } from '../config.ts'
import type { PiChatBinding } from '../family.ts'
import { recordAdoption } from '../family-table.ts'
import { sameAdoption } from '../engine-request.ts'
import { isPositiveInteger } from '../limits.ts'
import { declarationName, TOOL_NAME_RULES, toolNamesOf } from '../chat-completions/tool-names.ts'
import {
  defaultParameter,
  judgeParameter,
  PARAMETER_KINDS,
} from '../chat-completions/parameters.ts'
import { recordDeclaration } from '../chat-completions/projection.ts'
import type { FamilyMeter, GatewayField, ParameterTable } from '../chat-completions/vocabulary.ts'
import { createResponsesDecoder } from './decoder.ts'
import { toolJson } from './projection.ts'
import {
  encodeResponses,
  planResponses,
  responsesParameters,
  type ResponsesContext,
} from './request.ts'
import type { ResponsesLimits, ResponsesRecord } from './vocabulary.ts'

export type ResponsesBindingInput = Readonly<{
  bindingEfforts?: ReasoningEffortMapping | undefined
  record: ResponsesRecord
  supplier: Supplier
  meter: FamilyMeter
  limits: ResponsesLimits
  /** The byte limit of one image of this profile; absent, images have none. */
  imageBytes?: number
  /** The byte limit of one recording of this profile; absent, recordings have none. */
  voiceBytes?: number
  /** What the profile declares of one whole request; absent, the deployment default or no limit applies. */
  requestBytes?: number
  imageCount?: number
  /** The tool that reads a video for a record that reads video through the client; absent, no video goes. */
  videoReader?: string
  release(): Promise<void>
}>

/** The parameter fields the Responses interface has a member for. */
const RESPONSES_FIELDS: ReadonlySet<GatewayField> = new Set([
  'max_tokens',
  'temperature',
  'top_p',
  'stop',
  'frequency_penalty',
  'presence_penalty',
  'reasoning.effort',
  'response_format',
])

function wiredFields(table: ParameterTable): readonly GatewayField[] {
  const fields: GatewayField[] = []
  for (const kind of PARAMETER_KINDS) {
    const rule = table[kind]
    if (rule.support === 'unsupported') continue
    if ('field' in rule.wire) fields.push(rule.wire.field)
    else
      for (const mapped of Object.values(rule.wire))
        if (mapped !== 'unsupported') fields.push(mapped.field)
  }
  return fields
}

// The interface does not report which upstream served, so a pin must leave only one.
function pinsOneUpstream({ serving }: ResponsesRecord): boolean {
  return serving === null || (serving.order.length === 1 && serving.reports.length === 1)
}

function checkRecord(record: ResponsesRecord, adoption: Adoption): void {
  recordDeclaration(record)
  const { produces, accepts } = record.replay.formats
  if (!accepts.includes(produces))
    throw new RangeError(`record ${record.name}: replay formats must accept what they produce`)
  const { toolNames } = record.wire
  if (!TOOL_NAME_RULES.includes(toolNames.rule) || !isPositiveInteger(toolNames.maxLength))
    throw new RangeError(`record ${record.name}: wire.toolNames is not an engine rule`)
  if (!pinsOneUpstream(record))
    throw new RangeError(`record ${record.name}: the serving pin must name one upstream`)
  const fields = [...wiredFields(record.parameters), ...record.extensions.map(rule => rule.field)]
  for (const field of fields)
    if (!RESPONSES_FIELDS.has(field))
      throw new RangeError(`record ${record.name}: the interface has no member for ${field}`)
  for (const kind of PARAMETER_KINDS) {
    const fallback = defaultParameter(record.parameters, kind)
    if (fallback === null) continue
    const failure = judgeParameter(fallback, { record, adapter: adoption, outputLimit: null })
    if (failure !== null)
      throw new RangeError(`record ${record.name}: the default of ${kind} is ${failure.kind}`)
  }
}

function checkInput(input: ResponsesBindingInput, adoption: Adoption): void {
  const { record, supplier, meter, limits } = input
  if (!sameAdoption(adoption, supplier.adoption))
    throw new RangeError(`record ${record.name} does not have the adoption of the supplier`)
  if (record.route.provider !== supplier.provider || record.route.model !== supplier.model)
    throw new RangeError(`record ${record.name} does not have the route of the supplier`)
  if (!sameAdoption(meter.instance.basis.supplier.adoption, adoption))
    throw new RangeError(`the meter of record ${record.name} counts for another supplier`)
  checkRecord(record, adoption)
  if (
    !isPositiveInteger(limits.maxReasoningText) ||
    !isPositiveInteger(limits.toolArguments.maxBytes)
  )
    throw new RangeError('limits must bound reasoning text and tool arguments')
}

export function bindResponses(input: ResponsesBindingInput): PiChatBinding {
  const { record, supplier, meter } = input
  const adoption = recordAdoption(supplier.adoption.owner, record)
  checkInput(input, adoption)
  const limits = Object.freeze({
    toolArguments: Object.freeze({ ...input.limits.toolArguments }),
    maxReasoningText: input.limits.maxReasoningText,
  })
  const mediaLimits = wireLimits(record.wire, { image: input.imageBytes, voice: input.voiceBytes })
  const videoReader = record.wire.video === undefined ? null : (input.videoReader ?? null)
  const context: ResponsesContext = {
    images: { limits: mediaLimits, most: input.imageCount },
    record,
    meter,
    supplier,
    adapter: adoption,
    bindingEfforts: input.bindingEfforts,
    videoReader,
  }
  let released: Promise<void> | undefined
  return Object.freeze({
    supplier,
    adoption,
    mediaLimits,
    byReference: (reference: ContentReference) =>
      videoReader !== null && isVideoReference(reference),
    ...keptOf(record.wire.cache),
    ...(input.requestBytes === undefined ? {} : { requestBytes: input.requestBytes }),
    ...(input.imageCount === undefined ? {} : { imageCount: input.imageCount }),
    counting: meter.instance.basis,
    rules: Object.freeze({
      plan: (planInput: Parameters<typeof planResponses>[1]) => planResponses(context, planInput),
      parameters: (planInput: Parameters<typeof planResponses>[1]) =>
        responsesParameters(context, planInput),
    }),
    meter: meter.instance,
    endpoint: 'responses',
    replayFormat: record.replay.formats.produces,
    tools: Object.freeze({
      convertToModelPayload: (declaration: Parameters<typeof toolPayloadOf>[1]) =>
        toolPayloadOf(record, declaration, adoption),
    }),
    encode: (encodeInput: Parameters<typeof encodeResponses>[1]) =>
      encodeResponses(context, encodeInput),
    createDecoder: ({
      request,
      accounting,
    }: Readonly<{ request: LlmModelRequest; accounting: RouteAccounting }>) => {
      const names = toolNamesOf({
        profile: record.wire.toolNames,
        tools: request.tools,
        messages: request.messages,
        adapter: adoption,
      })
      if (!('ok' in names))
        throw new RangeError(
          `the request of a decoder has tool names that encode refuses: ${names.failure.kind}`,
        )
      const video =
        videoReader === null
          ? null
          : { reader: names.ok.wire(videoReader), table: videoTable(request) }
      return createResponsesDecoder({ record, accounting, limits, names: names.ok, video })
    },
    release(): Promise<void> {
      released ??= input.release()
      return released
    },
  } satisfies PiChatBinding)
}

function toolPayloadOf(
  record: ResponsesRecord,
  tool: Parameters<PiChatBinding['tools']['convertToModelPayload']>[0],
  adapter: Adoption,
): ReturnType<PiChatBinding['tools']['convertToModelPayload']> {
  const name = declarationName(record.wire.toolNames, tool.name, adapter)
  if (!('ok' in name)) return name
  if (tool.argumentsSchema.kind !== 'object')
    return { failure: { kind: 'unsupported', field: 'argumentsSchema', adapter } }
  return { ok: toolJson(name.ok, tool) }
}
