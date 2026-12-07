import type { ContentReference } from '@omne-harness/content-block'
import {
  DECISION_REPRESENTATION,
  GENERATION_REPRESENTATION,
  LIVE_REPRESENTATION,
  type Adoption,
  type FixedModelRequest,
  type LlmModelRequest,
  type Supplier,
  type TransportFailure,
} from '@omne-harness/model-contract'
import type {
  MaterializeFailure,
  SentFact,
  TransportDispatch,
} from '@omne-harness/model-contract/provider'
import type { JsonLimits, JsonValue } from '@omne-harness/json-text'
import type { Outcome } from '@omne-harness/operation-result'
import type {
  LiveEndpoint,
  PiTransportLimits,
  ProviderEndpoint,
  RouteAccounting,
} from './config.ts'
import { startMessage } from './live/wire.ts'
import { decisionsCodec } from './decisions/binding.ts'
import { generationCodec } from './images/binding.ts'
import {
  isBindingOf,
  type PiChatBinding,
  type PiFamilyBinding,
  type PiMaterializedMedia,
  type PiResponseDecoder,
} from './family.ts'
import { gatherMedia, imageSubjects, readOne, type PiMediaReader } from './media.ts'
import type { FitStep } from './media-fit.ts'

/** A binding paired with the request it sends: where it goes, how it is written, how the answer is read. */
export type PiRequestSend = Readonly<{
  adoption: Adoption
  endpoint: ProviderEndpoint
  representation: Adoption
  replayFormat: string | null
  requestBytes?: number
  subjects: readonly ContentReference[]
  media(
    read: PiMediaReader | undefined,
    signal: AbortSignal,
  ): Promise<Outcome<readonly PiMaterializedMedia[], MaterializeFailure>>
  readTarget(
    read: PiMediaReader | undefined,
    reference: ContentReference,
    step: FitStep,
    signal: AbortSignal,
  ): Promise<Outcome<PiMaterializedMedia, MaterializeFailure>>
  encode(
    media: readonly PiMaterializedMedia[],
    resent: TransportDispatch['resent'],
    omitted?: readonly ContentReference[],
  ): Outcome<
    Readonly<{
      body: JsonValue
      diagnostics: Encoded['diagnostics']
      replayPrefix: string
      replayCarried: boolean
    }>,
    TransportFailure
  >
  createDecoder(accounting: RouteAccounting): PiResponseDecoder<SentFact>
  /** Frames of a size the transport's own limits do not take: a generation's products. */
  frameLimits?: Pick<PiTransportLimits, 'maxEventBytes' | 'json'>
  /** How this send's answer is framed when it is not as its interface frames it. */
  framing?: 'whole'
  release(): Promise<void>
}>
/** A live session to open: the message that starts it, said once its socket is open. */
export type PiLiveSend = Readonly<{
  adoption: Adoption
  endpoint: LiveEndpoint
  representation: Adoption
  start: Readonly<Record<string, unknown>>
  release(): Promise<void>
}>
export type PiSend = PiRequestSend | PiLiveSend
export const isLiveSend = (send: PiSend): send is PiLiveSend => 'start' in send
type Encoded = Extract<ReturnType<PiChatBinding['encode']>, { ok: unknown }>['ok']

export type SendLimits = Readonly<{
  maxDecisionBytes: number | undefined
  maxProductBytes?: number | undefined
  json: JsonLimits
}>

export const NOT_IN_REQUEST: TransportFailure = Object.freeze({
  kind: 'invalid',
  field: 'supplier',
  reason: 'not-in-request',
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

function chatSend(
  binding: PiChatBinding,
  request: LlmModelRequest,
  index: number,
): Outcome<PiSend, TransportFailure> {
  const declaration = request.declarations[index]
  if (declaration === undefined) return { failure: NOT_IN_REQUEST }
  return {
    ok: {
      adoption: binding.adoption,
      endpoint: binding.endpoint,
      representation: request.representation,
      replayFormat: binding.replayFormat,
      ...(binding.requestBytes === undefined ? {} : { requestBytes: binding.requestBytes }),
      subjects: imageSubjects(request),
      media: (read, signal) => gatherMedia({ request, binding, read, signal }),
      readTarget: (read, reference, step, signal) => {
        const accepted = binding.mediaLimits(reference)
        if (accepted === null)
          return Promise.resolve({
            failure: {
              kind: 'unsupported' as const,
              field: 'request.media',
              adapter: binding.adoption,
            },
          })
        if (read === undefined)
          return Promise.resolve({
            failure: {
              kind: 'unavailable' as const,
              dependency: 'model-media',
              diagnostic: 'media-source-absent',
            },
          })
        return readOne(read, reference, { ...accepted, image: step }, signal)
      },
      encode: (media, resent, omitted) =>
        binding.encode({
          request,
          media,
          declaration,
          resent,
          ...(omitted === undefined ? {} : { omitted }),
        }),
      createDecoder: accounting => binding.createDecoder({ request, accounting }),
      release: binding.release,
    },
  }
}

/** Pairs a binding with a request of its own kind of model (MD-51); another kind answers unsupported. */
export function sendOf(
  binding: PiFamilyBinding,
  request: FixedModelRequest,
  index: number,
  limits: SendLimits,
): Outcome<PiSend, TransportFailure> {
  const unsupported = (field: string): { failure: TransportFailure } => ({
    failure: { kind: 'unsupported', field, adapter: binding.adoption },
  })
  switch (request.kind) {
    case 'llm':
      return isBindingOf(binding, 'llm')
        ? chatSend(binding, request, index)
        : unsupported('request.kind')
    case 'decisions': {
      if (!isBindingOf(binding, 'decisions')) return unsupported('request.kind')
      const { maxDecisionBytes, json } = limits
      if (maxDecisionBytes === undefined) return unsupported('limits.decisions')
      const codec = decisionsCodec(binding, request.ask, {
        maxRequestBytes: maxDecisionBytes,
        json,
      })
      return {
        ok: {
          adoption: binding.adoption,
          endpoint: binding.endpoint,
          representation: DECISION_REPRESENTATION,
          replayFormat: null,
          subjects: [],
          media: async () => ({ ok: [] }),
          readTarget: async () => ({ failure: NOT_IN_REQUEST }),
          ...codec,
          release: binding.release,
        },
      }
    }
    case 'live': {
      if (!isBindingOf(binding, 'live')) return unsupported('request.kind')
      if (request.history.length > 0) return unsupported('request.history')
      if (request.standby !== undefined) return unsupported('request.standby')
      const { instructions, voice } = request
      const audio = request.media.audio
      const start = startMessage({ model: binding.supplier.model, instructions, voice, audio })
      if ('failure' in start) return unsupported(start.failure)
      const { adoption, endpoint, release } = binding
      return {
        ok: {
          adoption,
          endpoint,
          representation: LIVE_REPRESENTATION,
          start: start.ok,
          release,
        },
      }
    }
    case 'generation': {
      if (!isBindingOf(binding, 'generation')) return unsupported('request.kind')
      const { maxProductBytes, json } = limits
      if (maxProductBytes === undefined) return unsupported('limits.generation')
      return {
        ok: {
          adoption: binding.adoption,
          endpoint: binding.endpoint,
          representation: GENERATION_REPRESENTATION,
          replayFormat: null,
          subjects: [],
          media: async () => ({ ok: [] }),
          readTarget: async () => ({ failure: NOT_IN_REQUEST }),
          ...generationCodec(binding, request.parameters, { maxProductBytes, json }),
          release: binding.release,
        },
      }
    }
    default: {
      const _exhaustive: never = request
      return _exhaustive
    }
  }
}
