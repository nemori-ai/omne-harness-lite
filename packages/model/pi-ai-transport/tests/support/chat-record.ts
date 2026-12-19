import type { JsonValue } from '@omne-harness/json-text'
import {
  decodeRevision,
  type Adoption,
  type AssembledModelInput,
  type LlmModelRequest,
  type ModelCountingBasis,
  type ModelProfile,
  type Parameter,
  type ProfileReplay,
  type ReplayDeclaration,
  type Supplier,
  type TransportFailure,
} from '@omne-harness/model-contract'
import {
  judgeModelRequest,
  judgeReplayDeclaration,
  type ReplayTreatment,
} from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type {
  ChatCompletionsLimits,
  ChatCompletionsRecord,
  FamilyMeter,
  ProjectedRequest,
  ReplayPart,
  ReplaySource,
  VendorHooks,
} from '../../src/chat-completions/index.ts'
import { recordAdoption, recordProvider, type PiModelRecordHead } from '../../src/index.ts'
import { argumentLimits, type ReplyBudget } from '../../src/reply-budget.ts'

export const OWNER = '@omne-harness/pi-ai-engine-test'
export const ROUTE: ChatCompletionsRecord['route'] = { provider: 'gateway', model: 'lab/model-a' }
export const SCOPE = 'gateway/lab/model-a'
export const FORMAT = 'lab-v1'

export function adoption(name: string): Adoption {
  return { owner: 'engine-test', name, revision: '1', digest: 'a'.repeat(64) }
}

export const LIMITS: ChatCompletionsLimits = {
  toolArguments: {
    maxDepth: 16,
    maxItems: 256,
    maxMembers: 64,
    maxNumberLength: 32,
  },
}

export const REPRESENTATION = adoption('representation')
export const SOURCE = adoption('source')
export const EXTENSION = adoption('extension-top-p')

export function testRecord(overrides: Partial<ChatCompletionsRecord> = {}): ChatCompletionsRecord {
  return {
    name: 'model-a',
    revision: '1',
    route: ROUTE,
    status: 'current',
    serving: { order: ['Lab'], reports: ['Lab'] },
    wire: {
      roles: { instruction: 'developer', reminder: 'user' },
      content: 'compact',
      cache: { kind: 'none' },
      image: { mediaTypes: ['image/png'], detail: 'auto' },
      fixed: [{ field: 'store', value: false }],
      usageTail: { maxFrames: 2 },
      toolNames: { rule: 'underscore/1', maxLength: 64 },
    },
    parameters: {
      'output-schema': {
        support: 'supported',
        default: { kind: 'absent' },
        accept: {},
        wire: { field: 'response_format' },
      },
      temperature: {
        support: 'supported',
        default: { kind: 'absent' },
        accept: { min: 0, max: 1 },
        wire: { field: 'temperature' },
      },
      'top-p': { support: 'unsupported' },
      'max-output-tokens': {
        support: 'supported',
        default: { kind: 'send', value: '1000' },
        accept: { max: '4096' },
        wire: { field: 'max_tokens' },
      },
      stop: {
        support: 'supported',
        default: { kind: 'absent' },
        accept: { maxItems: 2, maxLength: 8 },
        wire: { field: 'stop' },
      },
      'reasoning-effort': {
        support: 'supported',
        default: { kind: 'send', value: 'medium' },
        accept: {},
        wire: {
          none: 'unsupported',
          low: { field: 'reasoning.effort', value: 'low' },
          medium: { field: 'reasoning.effort', value: 'medium' },
          high: { field: 'reasoning.effort', value: 'high' },
          max: { field: 'reasoning.effort', value: 'xhigh' },
        },
      },
      seed: { support: 'unsupported' },
      'frequency-penalty': { support: 'unsupported' },
      'presence-penalty': { support: 'unsupported' },
    },
    extensions: [{ definition: EXTENSION, field: 'top_p' }],
    replay: {
      declaration: {},
      formats: { produces: FORMAT, accepts: [FORMAT] },
    },
    ...overrides,
  }
}

/** What the helpers below read of a record of any engine. */
export type AnyRecord = PiModelRecordHead &
  Readonly<{ replay: Pick<ChatCompletionsRecord['replay'], 'declaration'> }>

export function supplierOf(record: AnyRecord): Supplier {
  return {
    adoption: recordAdoption(OWNER, record),
    provider: recordProvider(record),
    model: record.route.model,
    credential: { layer: 'official' },
  }
}

export type EngineProbe = {
  checks: { applied: readonly Parameter[]; treatments: readonly ReplayTreatment[] }[]
  checkFailure: TransportFailure | undefined
  replays: {
    parts: readonly ReplayPart[]
    thinking: readonly string[]
    source: ReplaySource
  }[]
  views: ProjectedRequest[]
  representation: Adoption
  released: number
}

export function engineProbe(): EngineProbe {
  return {
    checks: [],
    checkFailure: undefined,
    replays: [],
    views: [],
    representation: REPRESENTATION,
    released: 0,
  }
}

function str(value: string): JsonValue {
  return { kind: 'string', value }
}

export function testHooks(probe: EngineProbe, reasoning = true): VendorHooks {
  return {
    reasoning: reasoning
      ? {
          seal: () => ({ ok: [] }),
          replay(parts, thinking, source) {
            probe.replays.push({ parts, thinking, source })
            if (parts.length === 0) return { ok: { kind: 'plain', text: thinking.join('') } }
            return {
              ok: {
                kind: 'details',
                details: parts.map(part => ({
                  type: str('reasoning.encrypted'),
                  data: part.payload,
                  format: str(part.format),
                })),
              },
            }
          },
        }
      : null,
    usage: () => ({ ok: { items: [], diagnostics: [] } }),
    toolSchema(schema): Outcome<JsonValue, TransportFailure> {
      if (schema.kind === 'object' && schema.entries.some(entry => entry.key === 'refuse'))
        return {
          failure: { kind: 'unsupported', field: 'schema', adapter: adoption('tool-schema') },
        }
      return { ok: schema }
    },
    check(input) {
      probe.checks.push({ applied: input.applied, treatments: input.treatments })
      return probe.checkFailure === undefined ? { ok: undefined } : { failure: probe.checkFailure }
    },
  }
}

export function testMeter(record: AnyRecord, probe: EngineProbe): FamilyMeter {
  const supplier = supplierOf(record)
  const basis: ModelCountingBasis = {
    supplier: { adoption: supplier.adoption, provider: supplier.provider, model: supplier.model },
    meter: adoption('meter'),
    tokenization: { kind: 'not-used', method: adoption('method') },
    prompt: { kind: 'provider-private', estimation: adoption('estimation') },
    projection: adoption('projection'),
    mediaTransform: adoption('media-transform'),
    replay: adoption('replay'),
    evidence: adoption('evidence'),
  }
  const unavailable = async (): Promise<Outcome<never, TransportFailure>> => ({
    failure: { kind: 'unavailable', dependency: 'meter', diagnostic: 'test' },
  })
  return {
    instance: {
      basis,
      measure: unavailable,
      measureCalibrated: unavailable,
    },
    represent(view) {
      probe.views.push(view)
      return {
        adoption: probe.representation,
        tokenInput: str(`turns:${view.turns.length}`),
        units: view.turns.map(turn => turn.message),
      }
    },
  }
}

const SHOWN = { toHuman: true, toModel: true }

export function textBlock(id: string, text: string, toModel = true): unknown {
  return { kind: 'text', id, visibility: { toHuman: true, toModel }, text }
}

export function imageBlock(id: string, mediaType = 'image/png'): unknown {
  return { kind: 'image', id, visibility: SHOWN, mediaType, inline: 'iVBORw0KGgo=' }
}

export const PICTURE = {
  storage: 'tests',
  key: 'picture-1',
  mediaType: 'image/png',
  bytes: '4',
  digest: 'd'.repeat(64),
}
/** An image block that refers to its bytes, measured as the intake leaves it. */
export function pictureBlock(id: string, ref = PICTURE, extra: object = {}): unknown {
  const facts = { kind: 'image', widthPixels: 640, heightPixels: 480 }
  return { kind: 'image', id, visibility: SHOWN, ref, transcript: null, facts, ...extra }
}
export const PICTURE_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
/** What a media source read for a reference: its bytes, their type and their measure. */
export function pictureRead(
  reference = PICTURE,
  mime = reference.mediaType,
  bytes = PICTURE_BYTES,
) {
  const measurement = {
    reference,
    bytes: String(bytes.byteLength),
    mediaType: mime,
    kind: 'image' as const,
    widthPixels: '640',
    heightPixels: '480',
  }
  return { reference, mime, bytes, measurement }
}

export const SPEECH = {
  storage: 'tests',
  key: 'speech-1',
  mediaType: 'audio/wav',
  bytes: '4',
  digest: 'e'.repeat(64),
}
/** A voice block that refers to its bytes, measured as the intake leaves it. */
export function speechBlock(id: string, ref = SPEECH): unknown {
  const facts = { kind: 'voice', durationMs: 1500, sampleRate: 16000, channels: 1 }
  return { kind: 'voice', id, visibility: SHOWN, ref, transcript: null, facts }
}
export const SPEECH_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46])
/** What a media source read for a voice reference. */
export function speechRead(reference = SPEECH, mime = reference.mediaType) {
  const measurement = {
    reference,
    bytes: String(SPEECH_BYTES.byteLength),
    mediaType: mime,
    kind: 'voice' as const,
    durationMs: '1500',
    sampleRate: '16000',
    channels: '1',
  }
  return { reference, mime, bytes: SPEECH_BYTES, measurement }
}

export const DOCUMENT = {
  storage: 'tests',
  key: 'document-1',
  mediaType: 'application/pdf',
  bytes: '5',
  digest: 'f'.repeat(64),
}
export const DOCUMENT_BYTES = new TextEncoder().encode('%PDF-')
/** A file block that refers to its bytes, as the intake leaves it. */
export function documentBlock(id: string, ref = DOCUMENT): unknown {
  return { kind: 'file', id, visibility: SHOWN, ref, transcript: null, facts: { kind: 'file' } }
}
export function documentRead(reference = DOCUMENT, mime = reference.mediaType) {
  const measurement = {
    reference,
    bytes: String(DOCUMENT_BYTES.byteLength),
    mediaType: mime,
    kind: 'file' as const,
  }
  return { reference, mime, bytes: DOCUMENT_BYTES, measurement }
}
/** The words a medium was made into, kept apart: Request Context stands them in as a file block. */
export const WORDS_TEXT = 'The passphrase is BLUE GIRAFFE 4172.'
export const WORDS = {
  storage: 'tests',
  key: 'words-1',
  mediaType: 'text/plain',
  bytes: String(new TextEncoder().encode(WORDS_TEXT).byteLength),
  digest: 'c'.repeat(64),
}
export function wordsBlock(id: string): unknown {
  return { kind: 'file', id, visibility: SHOWN, ref: WORDS, transcript: null }
}
export function wordsRead() {
  const bytes = new TextEncoder().encode(WORDS_TEXT)
  const measurement = {
    reference: WORDS,
    bytes: String(bytes.byteLength),
    mediaType: 'text/plain',
    kind: 'file' as const,
  }
  return { reference: WORDS, mime: 'text/plain', bytes, measurement }
}
export const NATIVE_PARSING = [{ id: 'file-parser', pdf: { engine: 'native' } }]
export const PDF_WIRE = { mediaTypes: ['application/pdf'], maxBytes: 1024 }

export function thinkingBlock(id: string, text: string): unknown {
  return { kind: 'thinking', id, visibility: SHOWN, text }
}

export function stateBlock(
  id: string,
  payload: string | JsonValue,
  pairs: readonly string[] = [],
): unknown {
  return {
    kind: 'reasoning_state',
    id,
    visibility: { toHuman: false, toModel: true },
    payload: typeof payload === 'string' ? str(payload) : payload,
    pairs,
  }
}

export function callBlock(id: string, callId: string, name = 'lookup'): unknown {
  return {
    kind: 'tool_call',
    id,
    visibility: SHOWN,
    callId,
    name,
    arguments: { kind: 'object', entries: [{ key: 'q', value: str('x') }] },
  }
}

export function resultBlock(id: string, callId: string): unknown {
  return { kind: 'tool_result', id, visibility: SHOWN, callId }
}

export function message(
  id: string,
  role: string,
  blocks: readonly unknown[],
  extra: object = {},
): unknown {
  return { id: `msg_${id.padEnd(22, '0')}`, role, blocks, ...extra }
}

export function tool(
  name: string,
  schema: JsonValue = { kind: 'object', entries: [{ key: 'type', value: str('object') }] },
): unknown {
  return { name, description: `${name} tool`, argumentsSchema: schema }
}

export type RequestParts = Readonly<{
  system?: readonly unknown[]
  messages?: readonly unknown[]
  tools?: readonly unknown[]
  toolChoice?: unknown
  parameters?: readonly unknown[]
  parameterAdoptions?: readonly unknown[]
  replay?: 'off'
  declaration?: ReplayDeclaration
  /** The window the request was prepared with; null leaves it out. */
  contextWindow?: Readonly<{
    tokens: string
    output: string
    compactionTriggerPercent: string
  }> | null
}>

/** The window a test request is prepared with unless it says otherwise: an output limit of 32768 tokens. */
export const TEST_WINDOW = {
  tokens: '200000',
  output: '32768',
  compactionTriggerPercent: '80',
} as const

export function declarationOf(record: AnyRecord): ReplayDeclaration {
  const judged = judgeReplayDeclaration(
    {
      provider: record.route.provider,
      model: record.route.model,
      replay: record.replay.declaration,
    },
    0,
  )
  if (!('ok' in judged)) throw new Error(`test record declaration: ${judged.failure.reason}`)
  return judged.ok
}

export function fixedRequest(record: AnyRecord, parts: RequestParts = {}): LlmModelRequest {
  const judged = judgeModelRequest('llm', {
    kind: 'llm',
    profile: adoption('profile'),
    ...(parts.contextWindow === null ? {} : { contextWindow: parts.contextWindow ?? TEST_WINDOW }),
    suppliers: [supplierOf(record)],
    fallback: false,
    retryPolicy: adoption('retry'),
    parameters: parts.parameters ?? [],
    system: parts.system ?? [],
    messages: parts.messages ?? [message('u1', 'user', [textBlock('b1', 'hello')])],
    tools: parts.tools ?? [],
    toolChoice: parts.toolChoice ?? 'auto',
    ...(parts.replay === undefined ? {} : { replay: parts.replay }),
    declarations: [parts.declaration ?? declarationOf(record)],
    representation: REPRESENTATION,
    parameterAdoptions: parts.parameterAdoptions ?? [],
    source: SOURCE,
  })
  if (!('ok' in judged)) throw new Error(`test request refused: ${JSON.stringify(judged.failure)}`)
  return judged.ok
}

export function assembledOf(request: LlmModelRequest): AssembledModelInput {
  return {
    followUp: 'expected',
    change: 'none',
    continues: null,
    system: request.system,
    messages: request.messages,
    tools: request.tools,
    toolChoice: request.toolChoice,
    parameters: request.parameters,
    ...(request.replay === undefined ? {} : { replay: request.replay }),
    representation: request.representation,
    source: request.source,
  }
}

export function profileOf(
  record: AnyRecord,
  options: Readonly<{ replay?: ProfileReplay; outputLimit?: string }> = {},
): ModelProfile<'llm'> {
  const revision = decodeRevision('1')
  if (!('ok' in revision)) throw new Error('revision')
  const supplier = supplierOf(record)
  const limit = { provided: options.outputLimit ?? '8192', upstream: [] }
  return {
    identity: { kind: 'llm', scope: { kind: 'factory' }, route: 'test' },
    adoption: adoption('profile'),
    revision: revision.ok,
    updatedAt: '2026-10-22T00:00:00Z',
    availability: 'active',
    definition: {
      kind: 'llm',
      suppliers: [
        {
          adoption: supplier.adoption,
          provider: supplier.provider,
          model: supplier.model,
          ...(options.replay === undefined ? {} : { replay: options.replay }),
        },
      ],
      fallback: false,
      input: ['text', 'image'],
      output: ['text'],
      context: {
        window: { provided: '100000', upstream: [] },
        input: null,
        output: limit,
        compactionTriggerPercent: '80',
      },
      limits: [],
      parameters: [],
      representation: REPRESENTATION,
      meter: adoption('meter'),
      retryPolicy: adoption('retry'),
    },
  }
}

/** The reply budget of a request with the test window: its output limit, eight bytes a token. */
export const TEST_BUDGET: ReplyBudget = Object.freeze({
  outputTokens: 32_768,
  bufferBytes: 262_144,
})

/** The limits tool arguments are read with under the test budget. */
export const TEST_ARGUMENT_LIMITS = argumentLimits(LIMITS.toolArguments, TEST_BUDGET)
