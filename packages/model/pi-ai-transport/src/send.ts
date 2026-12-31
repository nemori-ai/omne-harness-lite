import {
  DECISION_REPRESENTATION,
  EMBEDDING_REPRESENTATION,
  GENERATION_REPRESENTATION,
  LIVE_REPRESENTATION,
  RERANK_REPRESENTATION,
  type Adoption,
  type FixedModelRequest,
  type LiveAsk,
  type LlmModelRequest,
  type ReadingItem,
  type Supplier,
  type TransportFailure,
} from '@omne-harness/model-contract'
import type { ContentReference } from '@omne-harness/content-block'
import type {
  MaterializeFailure,
  SentFact,
  TransportDispatch,
} from '@omne-harness/model-contract/provider'
import type { JsonLimits, JsonValue } from '@omne-harness/json-text'
import type { Outcome } from '@omne-harness/operation-result'
import type {
  FrameLimits,
  LiveDirectEndpoint,
  LiveEndpoint,
  ProviderEndpoint,
  RouteAccounting,
} from './config.ts'
import type { AppendLimit } from './live/outbox.ts'
import { directSession, startMessage } from './live/wire.ts'
import { frameLimitsOf, replyBudgetOf } from './reply-budget.ts'
import { decisionsCodec } from './decisions/binding.ts'
import { generationCodec } from './images/binding.ts'
import { embeddingCodec, rerankCodec } from './reading/codec.ts'
import { mediaInputs } from './reading/items.ts'
import {
  isBindingOf,
  type CarriedState,
  type PiChatBinding,
  type PiDecisionsBinding,
  type PiEmbeddingBinding,
  type PiFamilyBinding,
  type PiGenerationBinding,
  type PiLiveBinding,
  type PiMaterializedMedia,
  type PiRerankBinding,
  type PiResponseDecoder,
} from './family.ts'
import {
  gatherGenerationMedia,
  gatherMedia,
  fitPlaces,
  generationInputs,
  mediaPlaces,
  readOne,
  uniqueReferences,
  type FitPlace,
  type OmittedBlocks,
  type PiMediaReader,
} from './media.ts'
import type { ContinuedMarks } from './wire-prefix.ts'

export type PiMadeFile = Pick<PiMaterializedMedia, 'reference' | 'mime' | 'bytes'>
/** A binding paired with the request it sends: where it goes, how it is written, how the answer is read. */
export type PiUploads = Readonly<{
  media: readonly ContentReference[]
  made: readonly PiMadeFile[]
  deadlineMs: number
}>
export type PiRequestSend = Readonly<{
  adoption: Adoption
  endpoint: ProviderEndpoint
  representation: Adoption
  replayFormat: string | null
  opening?: true
  kept?: string | null
  effort?: string | null
  requestBytes?: number
  imageCount?: number
  references: readonly ContentReference[]
  places: readonly FitPlace[]
  media(
    read: PiMediaReader | undefined,
    signal: AbortSignal,
  ): Promise<Outcome<readonly PiMaterializedMedia[], MaterializeFailure>>
  readPlace(
    read: PiMediaReader,
    place: FitPlace,
    signal: AbortSignal,
  ): Promise<Outcome<PiMaterializedMedia, MaterializeFailure>>
  encode(
    media: readonly PiMaterializedMedia[],
    unaccepted: TransportDispatch['unaccepted'],
    omitted?: OmittedBlocks,
    continued?: ContinuedMarks,
    keepAlive?: true,
  ): Outcome<
    Readonly<{
      body: JsonValue
      systemMessages?: number
      diagnostics: Encoded['diagnostics']
      replayPrefix: string
      carried: readonly CarriedState[]
    }>,
    TransportFailure
  >
  createDecoder(accounting: RouteAccounting): PiResponseDecoder<SentFact>
  /** Frames of a size the transport's own limits do not take: a generation's products. */
  frameLimits?: FrameLimits
  /** How this send's answer is framed when it is not as its interface frames it. */
  framing?: 'whole'
  uploads?: PiUploads
  filed?: Readonly<{ files: URL; endpoint: string }>
  release(): Promise<void>
}>
/** A live session to open: the message said once its socket is open, or the session a direct one is made with. */
export type PiLiveSend = Readonly<{
  adoption: Adoption
  endpoint: LiveEndpoint | LiveDirectEndpoint
  representation: Adoption
  via: 'link' | 'direct'
  start: Readonly<Record<string, unknown>>
  asks?: readonly LiveAsk[]
  append: AppendLimit
  shorterHistories?: readonly number[]
  release(): Promise<void>
}>
export type PiSend = PiRequestSend | PiLiveSend
export const isLiveSend = (send: PiSend): send is PiLiveSend => 'start' in send
type Encoded = Extract<ReturnType<PiChatBinding['encode']>, { ok: unknown }>['ok']

export type SendLimits = Readonly<{
  maxDecisionBytes: number | undefined
  maxProductBytes?: number | undefined
  maxVectorBytes?: number | undefined
  json: JsonLimits
}>

export const NOT_IN_REQUEST: TransportFailure = Object.freeze({
  kind: 'invalid',
  field: 'supplier',
  reason: 'not-in-request',
})

const NO_OUTPUT_BUDGET: TransportFailure = Object.freeze({
  kind: 'invalid',
  field: 'contextWindow',
  reason: 'missing',
})

function sameSupplier(left: Supplier, right: Supplier): boolean {
  return (
    left.credential.layer === right.credential.layer &&
    left.provider === right.provider &&
    left.model === right.model &&
    left.adoption.owner === right.adoption.owner &&
    left.adoption.name === right.adoption.name &&
    left.adoption.revision === right.adoption.revision &&
    left.adoption.digest === right.adoption.digest
  )
}

/** Where the request names this supplier; a negative index when it does not. */
export function supplierIndex(request: FixedModelRequest, supplier: Supplier): number {
  return request.suppliers.findIndex(item => sameSupplier(item, supplier))
}

const effortOf = ({ parameters }: LlmModelRequest): string | null =>
  parameters.find(parameter => parameter.kind === 'reasoning-effort')?.value ?? null

function chatSend(
  binding: PiChatBinding,
  request: LlmModelRequest,
  index: number,
  limits: SendLimits,
): Outcome<PiSend, TransportFailure> {
  const declaration = request.declarations[index]
  if (declaration === undefined) return { failure: NOT_IN_REQUEST }
  const budget = replyBudgetOf(request)
  if (budget === null) return { failure: NO_OUTPUT_BUDGET }
  return {
    ok: {
      adoption: binding.adoption,
      endpoint: binding.endpoint,
      representation: request.representation,
      replayFormat: binding.replayFormat,
      ...(request.chain?.followUp === 'opening' ? { opening: true as const } : {}),
      ...(binding.kept === undefined ? {} : { kept: binding.kept }),
      ...(binding.historyPerEffort === true ? { effort: effortOf(request) } : {}),
      ...(binding.requestBytes === undefined ? {} : { requestBytes: binding.requestBytes }),
      ...(binding.imageCount === undefined ? {} : { imageCount: binding.imageCount }),
      references: uniqueReferences(mediaPlaces(request)),
      places: fitPlaces(request, binding.mediaLimits),
      media: (read, signal) => gatherMedia({ request, binding, read, signal }),
      readPlace: (read, place, signal) => readOne(read, place.reference, place.limits, signal),
      encode: (media, unaccepted, omitted, continued, keepAlive) =>
        binding.encode({
          request,
          media,
          declaration,
          unaccepted,
          ...(omitted === undefined ? {} : { omitted }),
          ...(continued === undefined ? {} : { continued }),
          ...(keepAlive === undefined ? {} : { keepAlive }),
        }),
      createDecoder: accounting => binding.createDecoder({ request, accounting, budget }),
      frameLimits: frameLimitsOf(budget, limits.json),
      release: binding.release,
    },
  }
}

type Unsupported = (field: string) => { failure: TransportFailure }

function decisionsSend(
  binding: PiDecisionsBinding,
  request: Extract<FixedModelRequest, { kind: 'decisions' }>,
  { maxDecisionBytes, json }: SendLimits,
  unsupported: Unsupported,
): Outcome<PiSend, TransportFailure> {
  if (maxDecisionBytes === undefined) return unsupported('limits.decisions')
  const codec = decisionsCodec(binding, request.ask, { maxRequestBytes: maxDecisionBytes, json })
  return {
    ok: {
      adoption: binding.adoption,
      endpoint: binding.endpoint,
      representation: DECISION_REPRESENTATION,
      replayFormat: null,
      references: [],
      places: [],
      media: async () => ({ ok: [] }),
      readPlace: async () => ({ failure: NOT_IN_REQUEST }),
      ...codec,
      release: binding.release,
    },
  }
}

function liveSend(
  binding: PiLiveBinding,
  request: Extract<FixedModelRequest, { kind: 'live' }>,
  unsupported: Unsupported,
): Outcome<PiSend, TransportFailure> {
  if (request.standby !== undefined) return unsupported('request.standby')
  const { instructions, history, voice, media, asks = [], shorterHistories = [] } = request
  const model = binding.supplier.model
  const start =
    media.via === 'link'
      ? startMessage({ model, instructions, history, voice, audio: media.audio, asks })
      : directSession({ model, instructions, history, voice, asks })
  if ('failure' in start) return unsupported(start.failure)
  const { adoption, append, release } = binding
  return {
    ok: {
      adoption,
      endpoint: media.via === 'link' ? binding.endpoint : 'live-sessions-direct',
      representation: LIVE_REPRESENTATION,
      via: media.via,
      start: start.ok,
      append,
      ...(shorterHistories.length === 0 ? {} : { shorterHistories }),
      ...(asks.length === 0 ? {} : { asks }),
      release,
    },
  }
}

function generationSend(
  binding: PiGenerationBinding,
  request: Extract<FixedModelRequest, { kind: 'generation' }>,
  { maxProductBytes, json }: SendLimits,
  unsupported: Unsupported,
): Outcome<PiSend, TransportFailure> {
  if (maxProductBytes === undefined) return unsupported('limits.generation')
  const inputs = generationInputs(binding, request.parameters)
  return {
    ok: {
      adoption: binding.adoption,
      endpoint: binding.endpoint,
      representation: GENERATION_REPRESENTATION,
      replayFormat: null,
      references: inputs.map(input => input.reference),
      places: [],
      media: (read, signal) => gatherGenerationMedia(inputs, read, signal),
      readPlace: async () => ({ failure: NOT_IN_REQUEST }),
      ...generationCodec(
        binding,
        request.parameters,
        { maxProductBytes, json },
        Number(request.deadlineMs),
      ),
      release: binding.release,
    },
  }
}

type Reading<K extends 'embedding' | 'rerank'> = Extract<FixedModelRequest, { kind: K }>

function readingSend(
  binding: PiEmbeddingBinding | PiRerankBinding,
  representation: Adoption,
  items: readonly ReadingItem[],
  codec: ReturnType<typeof embeddingCodec>,
  unsupported: Unsupported,
): Outcome<PiSend, TransportFailure> {
  const inputs = mediaInputs(items, binding.media)
  if (inputs === null) return unsupported('request.media')
  return {
    ok: {
      adoption: binding.adoption,
      endpoint: binding.endpoint,
      representation,
      replayFormat: null,
      references: inputs.map(({ reference }) => reference),
      places: [],
      media: (read, signal) => gatherGenerationMedia(inputs, read, signal),
      readPlace: async () => ({ failure: NOT_IN_REQUEST }),
      ...codec,
      release: binding.release,
    },
  }
}

function embeddingSend(
  binding: PiEmbeddingBinding,
  { ask }: Reading<'embedding'>,
  { maxVectorBytes, json }: SendLimits,
  unsupported: Unsupported,
): Outcome<PiSend, TransportFailure> {
  if (maxVectorBytes === undefined) return unsupported('limits.embedding')
  const codec = embeddingCodec(binding, ask, { maxResultBytes: maxVectorBytes, json })
  return readingSend(binding, EMBEDDING_REPRESENTATION, ask.items, codec, unsupported)
}

function rerankSend(
  binding: PiRerankBinding,
  { ask }: Reading<'rerank'>,
  { json }: SendLimits,
  unsupported: Unsupported,
): Outcome<PiSend, TransportFailure> {
  const items = [ask.query, ...ask.documents]
  return readingSend(
    binding,
    RERANK_REPRESENTATION,
    items,
    rerankCodec(binding, ask, { json }),
    unsupported,
  )
}

/** Pairs a binding with a request of its own kind of model (MD-51); another kind answers unsupported. */
export function sendOf(
  binding: PiFamilyBinding,
  request: FixedModelRequest,
  index: number,
  limits: SendLimits,
): Outcome<PiSend, TransportFailure> {
  const unsupported: Unsupported = field => ({
    failure: { kind: 'unsupported', field, adapter: binding.adoption },
  })
  switch (request.kind) {
    case 'llm':
      return isBindingOf(binding, 'llm')
        ? chatSend(binding, request, index, limits)
        : unsupported('request.kind')
    case 'decisions':
      return isBindingOf(binding, 'decisions')
        ? decisionsSend(binding, request, limits, unsupported)
        : unsupported('request.kind')
    case 'live':
      return isBindingOf(binding, 'live')
        ? liveSend(binding, request, unsupported)
        : unsupported('request.kind')
    case 'generation':
      return isBindingOf(binding, 'generation')
        ? generationSend(binding, request, limits, unsupported)
        : unsupported('request.kind')
    case 'embedding':
      return isBindingOf(binding, 'embedding')
        ? embeddingSend(binding, request, limits, unsupported)
        : unsupported('request.kind')
    case 'rerank':
      return isBindingOf(binding, 'rerank')
        ? rerankSend(binding, request, limits, unsupported)
        : unsupported('request.kind')
    default: {
      const _exhaustive: never = request
      return _exhaustive
    }
  }
}
