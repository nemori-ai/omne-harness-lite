import { keptOf } from '../cache-mode.ts'
import { wireLimits } from '../media.ts'
import type { RouteAccounting } from '../config.ts'
import type {
  Adoption,
  LlmModelRequest,
  ReasoningEffortMapping,
  Supplier,
  MediaReaderBinding,
} from '@omne-harness/model-contract'
import { recordAdoption } from '../family-table.ts'
import { isPositiveInteger } from '../limits.ts'
import type { PiChatBinding } from '../family.ts'
import { createChatCompletionsDecoder } from './decoder.ts'
import { GATEWAY_FIELDS } from './gateway.ts'
import { defaultParameter, judgeParameter, PARAMETER_KINDS } from './parameters.ts'
import { convertTool, recordDeclaration } from './projection.ts'
import { encodeRequest, planRequest, requestParameters, type RequestContext } from './request.ts'
import { TOOL_NAME_RULES, toolNamesOf, type ToolNames } from './tool-names.ts'
import type {
  ChatCompletionsLimits,
  ChatCompletionsRecord,
  FamilyMeter,
  GatewayField,
  ParameterTable,
  VendorHooks,
} from './vocabulary.ts'

export type ChatCompletionsBindingInput = Readonly<{
  bindingEfforts?: ReasoningEffortMapping | undefined
  record: ChatCompletionsRecord
  supplier: Supplier
  hooks: VendorHooks
  meter: FamilyMeter
  limits: ChatCompletionsLimits
  /** The byte limit of one image of this profile; absent, images have none. */
  imageBytes?: number
  /** What the profile declares of one whole request; absent, the deployment default or no limit applies. */
  requestBytes?: number
  imageCount?: number
  /** The byte limit of one voice of this profile; absent, voices have none. */
  voiceBytes?: number
  /** The tool that reads a video; absent, a request with a video is unsupported. */
  reader?: MediaReaderBinding
  release(): Promise<void>
}>

function sameAdoption(left: Adoption, right: Adoption): boolean {
  return (
    left.owner === right.owner &&
    left.name === right.name &&
    left.revision === right.revision &&
    left.digest === right.digest
  )
}

function parameterFields(table: ParameterTable): readonly GatewayField[] {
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

function checkInput(input: ChatCompletionsBindingInput, adoption: Adoption): void {
  const { record, supplier, meter } = input
  if (!sameAdoption(adoption, supplier.adoption))
    throw new RangeError(`record ${record.name} does not have the adoption of the supplier`)
  if (record.route.provider !== supplier.provider || record.route.model !== supplier.model)
    throw new RangeError(`record ${record.name} does not have the route of the supplier`)
  if (!sameAdoption(meter.instance.basis.supplier.adoption, adoption))
    throw new RangeError(`the meter of record ${record.name} counts for another supplier`)
  recordDeclaration(record)
  const { produces, accepts } = record.replay.formats
  if (!accepts.includes(produces))
    throw new RangeError(`record ${record.name}: replay formats must accept what they produce`)
  if (!Number.isSafeInteger(record.wire.usageTail.maxFrames) || record.wire.usageTail.maxFrames < 0)
    throw new RangeError(
      `record ${record.name}: usageTail.maxFrames must be a non-negative integer`,
    )
  checkToolNames(record)
  for (const kind of PARAMETER_KINDS) {
    const fallback = defaultParameter(record.parameters, kind)
    if (fallback === null) continue
    const failure = judgeParameter(fallback, { record, adapter: adoption, outputLimit: null })
    if (failure !== null)
      throw new RangeError(`record ${record.name}: the default of ${kind} is ${failure.kind}`)
  }
  checkFields(record)
  checkLimits(input.limits)
}

function checkToolNames(record: ChatCompletionsRecord): void {
  const { toolNames } = record.wire
  if (typeof toolNames !== 'object' || toolNames === null)
    throw new RangeError(`record ${record.name}: wire.toolNames must be an object`)
  if (!TOOL_NAME_RULES.includes(toolNames.rule))
    throw new RangeError(`record ${record.name}: wire.toolNames.rule is not an engine rule`)
  if (!isPositiveInteger(toolNames.maxLength))
    throw new RangeError(
      `record ${record.name}: wire.toolNames.maxLength must be a positive integer`,
    )
}

const JSON_LIMIT_NAMES = [
  'maxBytes',
  'maxDepth',
  'maxItems',
  'maxMembers',
  'maxStringLength',
  'maxNumberLength',
] as const satisfies readonly (keyof ChatCompletionsLimits['toolArguments'])[]

function checkLimits(limits: ChatCompletionsLimits): void {
  if (typeof limits !== 'object' || limits === null)
    throw new RangeError('limits must be an object')
  if (!isPositiveInteger(limits.maxReasoningText))
    throw new RangeError('limits.maxReasoningText must be a positive integer')
  if (typeof limits.toolArguments !== 'object' || limits.toolArguments === null)
    throw new RangeError('limits.toolArguments must be an object')
  for (const name of JSON_LIMIT_NAMES)
    if (!isPositiveInteger(limits.toolArguments[name]))
      throw new RangeError(`limits.toolArguments.${name} must be a positive integer`)
}

function checkFields(record: ChatCompletionsRecord): void {
  const known = new Set<string>(GATEWAY_FIELDS)
  const owned = new Set(parameterFields(record.parameters))
  const claim = (field: GatewayField, what: string): void => {
    if (!known.has(field))
      throw new RangeError(`record ${record.name}: ${what} names unknown field ${field}`)
    if (owned.has(field))
      throw new RangeError(`record ${record.name}: ${what} writes ${field} a second time`)
    owned.add(field)
  }
  for (const rule of record.extensions) claim(rule.field, 'an extension')
  for (const param of record.wire.fixed) claim(param.field, 'a fixed value')
}

function decoderNames(
  record: ChatCompletionsRecord,
  adapter: Adoption,
  request: LlmModelRequest,
): ToolNames {
  const names = toolNamesOf({
    profile: record.wire.toolNames,
    tools: request.tools,
    messages: request.messages,
    adapter,
  })
  if (!('ok' in names))
    throw new RangeError(
      `the request of a decoder has tool names that encode refuses: ${names.failure.kind}`,
    )
  return names.ok
}

export function bindChatCompletions(input: ChatCompletionsBindingInput): PiChatBinding {
  const { record, supplier, hooks, meter } = input
  const adoption = recordAdoption(supplier.adoption.owner, record)
  checkInput(input, adoption)
  const limits = Object.freeze({
    toolArguments: Object.freeze({ ...input.limits.toolArguments }),
    maxReasoningText: input.limits.maxReasoningText,
  })
  const mediaLimits = wireLimits(record.wire, { image: input.imageBytes, voice: input.voiceBytes })
  const context: RequestContext = {
    images: { limits: mediaLimits, most: input.imageCount },
    bindingEfforts: input.bindingEfforts,
    record,
    hooks,
    meter,
    supplier,
    adapter: adoption,
    reader: input.reader ?? null,
  }
  let released: Promise<void> | undefined
  return Object.freeze({
    supplier,
    adoption,
    mediaLimits,
    ...keptOf(record.wire.cache),
    ...(input.requestBytes === undefined ? {} : { requestBytes: input.requestBytes }),
    ...(input.imageCount === undefined ? {} : { imageCount: input.imageCount }),
    counting: meter.instance.basis,
    rules: Object.freeze({
      plan: (planInput: Parameters<typeof planRequest>[1]) => planRequest(context, planInput),
      parameters: (planInput: Parameters<typeof planRequest>[1]) =>
        requestParameters(context, planInput),
    }),
    meter: meter.instance,
    endpoint: 'chat-completions',
    replayFormat: record.replay.formats.produces,
    tools: Object.freeze({
      convertToModelPayload: (declaration: Parameters<typeof convertTool>[0]) =>
        convertTool(declaration, hooks, record.wire.toolNames, adoption),
    }),
    encode: (encodeInput: Parameters<typeof encodeRequest>[1]) =>
      encodeRequest(context, encodeInput),
    createDecoder: ({
      request,
      accounting,
    }: Readonly<{ request: LlmModelRequest; accounting: RouteAccounting }>) =>
      createChatCompletionsDecoder({
        record,
        accounting,
        hooks,
        limits,
        names: decoderNames(record, adoption, request),
      }),
    release(): Promise<void> {
      released ??= input.release()
      return released
    },
  } satisfies PiChatBinding)
}
