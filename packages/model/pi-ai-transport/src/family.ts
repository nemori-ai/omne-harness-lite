import {
  PROTOCOLS,
  type DecisionsEndpoint,
  type EmbeddingEndpoint,
  type GenerationEndpoint,
  type RerankEndpoint,
  type LiveEndpoint,
  type EngineEndpoint,
  type ProviderEndpoint,
  type RouteAccounting,
} from './config.ts'
import type { AppendLimit } from './live/outbox.ts'
import type { Outcome } from '@omne-harness/operation-result'
import type { JsonValue } from '@omne-harness/json-text'
import type { ContentBlock, ContentReference } from '@omne-harness/content-block'
import type { ChatMessageId } from './chat-completions/vocabulary.ts'
import type {
  Adoption,
  Supplier,
  LlmModelRequest,
  ModelKind,
  ModelRequestRules,
  ModelCountingBasis,
  TransportFailure,
  ModelFault,
  EmbeddingForm,
  EmbeddingPurpose,
  MeterRepresentation,
  MediaMeasurementFact,
  ReplayDeclaration,
  GenerationOutput,
  GenerationParameterDeclaration,
  GenerationParameterName,
} from '@omne-harness/model-contract'
import type {
  ModelMediaLimits,
  CalibratedInputMeter,
  ModelToolPayloadAdapter,
  SentFact,
  TransportFact,
  TransportDispatch,
  ProviderDiagnostic,
} from '@omne-harness/model-contract/provider'
import type { ProductFiles } from './product-files.ts'
import type { ReadingMedia } from './reading/binding.ts'
import type { ReplyBudget } from './reply-budget.ts'
import type { ContinuedMarks } from './wire-prefix.ts'

export type Refusal = Readonly<{ fault: ModelFault; at: string | null; reason: string }>
export type CarriedState = Readonly<{ message: ChatMessageId; at: string | null }>
export type PiProtocolFrame =
  | Readonly<{ kind: 'data'; value: JsonValue }>
  | Readonly<{ kind: 'end-marker' }>
export interface PiResponseDecoder<F extends SentFact = TransportFact> {
  accept(frame: PiProtocolFrame): Outcome<readonly F[], ModelFault>
  end(): Outcome<readonly F[], ModelFault>
  frameDropped?(): Outcome<readonly F[], ModelFault>
  cutOff?(): readonly F[]
  refused?(status: number, body: string): Refusal | null
  acceptProduct?(
    input: Readonly<{ into: string; mediaType: string | null; files: ProductFiles }>,
  ): Outcome<readonly F[], ModelFault>
}
export type PiMaterializedMedia = Readonly<{
  reference: ContentReference
  mime: string
  bytes: Uint8Array
  measurement: MediaMeasurementFact
}>
export type PiChatBinding = Readonly<{
  supplier: Supplier
  adoption: Adoption
  /** What this model takes of a referenced medium; null: it takes none of this kind. */
  mediaLimits(reference: ContentReference): ModelMediaLimits | null
  requestBytes?: number
  imageCount?: number
  kept?: string | null
  historyPerEffort?: true
  counting: ModelCountingBasis
  rules: ModelRequestRules
  meter: CalibratedInputMeter
  /** The gateway interface this binding encodes for; the route gives its address. */
  endpoint: EngineEndpoint
  replayFormat: string | null
  tools: ModelToolPayloadAdapter<JsonValue>
  encode(
    input: Readonly<{
      request: LlmModelRequest
      media: readonly PiMaterializedMedia[]
      declaration: ReplayDeclaration
      unaccepted: TransportDispatch['unaccepted']
      omitted?: ReadonlySet<ContentBlock>
      continued?: ContinuedMarks
      keepAlive?: true
    }>,
  ): Outcome<
    Readonly<{
      body: JsonValue
      systemMessages: number
      representation: Extract<MeterRepresentation, { kind: 'materialized' }>
      diagnostics: readonly ProviderDiagnostic[]
      /** The prefix of this request; a reply it produces records it in its replay mark. */
      replayPrefix: string
      carried: readonly CarriedState[]
    }>,
    TransportFailure
  >
  createDecoder(
    input: Readonly<{ request: LlmModelRequest; accounting: RouteAccounting; budget: ReplyBudget }>,
  ): PiResponseDecoder
  release(): Promise<void>
}>
export type PiDecisionsBinding = Readonly<{
  supplier: Supplier
  adoption: Adoption
  endpoint: DecisionsEndpoint
  maxQuestions: number | null
  only?: readonly string[]
  release(): Promise<void>
}>
export type PiLiveBinding = Readonly<{
  supplier: Supplier
  adoption: Adoption
  endpoint: LiveEndpoint
  append: AppendLimit
  release(): Promise<void>
}>
export type GenerationMediaEntry =
  | 'image_url'
  | 'video_url'
  | 'audio_url'
  | 'input_audio'
  | 'sound'
  | 'address'
export type GenerationMediaWire = Readonly<{
  frame?: 'first_frame' | 'last_frame'
  entry: GenerationMediaEntry
  /** The field holds one medium, not a list of them. */
  single?: true
  formats?: Readonly<Record<string, string>>
  /** The bytes go to the provider's own store first; the request names the address it gives. */
  delivery?: 'upload'
}>
export type GenerationWireField = Readonly<{
  field: string
  values?: Readonly<Record<string, string>>
  numeric?: true
  media?: GenerationMediaWire
  file?: Readonly<{ mediaType: string }>
  pairs?: readonly [string, string]
  lead?: string
  within?: readonly [string, ...string[]]
  alsoWithin?: readonly [string, ...string[]]
  sets?: GenerationFixed
  framing?: 'whole'
}>
export type GenerationFixed = Readonly<
  Record<string, string | number | boolean | readonly string[]>
>
export type GenerationUsage = Readonly<{ header: string; unit: string }>
export type PiGenerationBinding = Readonly<{
  supplier: Supplier
  adoption: Adoption
  endpoint: GenerationEndpoint
  output: GenerationOutput
  parameters: readonly GenerationParameterDeclaration[]
  wire: Readonly<Partial<Record<GenerationParameterName, GenerationWireField>>>
  fixed?: GenerationFixed
  usage?: GenerationUsage
  framing?: 'whole'
  release(): Promise<void>
}>
export type PiEmbeddingBinding = Readonly<{
  supplier: Supplier
  adoption: Adoption
  endpoint: EmbeddingEndpoint
  dimensions: readonly [string, ...string[]]
  forms: readonly [EmbeddingForm, ...EmbeddingForm[]]
  space: string
  purposes: Readonly<Partial<Record<EmbeddingPurpose, string>>>
  purposeField: string
  media: ReadingMedia
  fixed: Readonly<Record<string, string | boolean>>
  release(): Promise<void>
}>
export type PiRerankBinding = Readonly<{
  supplier: Supplier
  adoption: Adoption
  endpoint: RerankEndpoint
  media: ReadingMedia
  fixed: Readonly<Record<string, string | boolean>>
  release(): Promise<void>
}>
export type PiFamilyBinding =
  | PiChatBinding
  | PiDecisionsBinding
  | PiLiveBinding
  | PiGenerationBinding
  | PiEmbeddingBinding
  | PiRerankBinding
type EndpointOf<K extends ModelKind> = {
  [E in ProviderEndpoint]: (typeof PROTOCOLS)[E]['kind'] extends K ? E : never
}[ProviderEndpoint]
/** Whether a binding serves a kind of model; the table of interfaces answers, not the name of the interface. */
export function isBindingOf<K extends ModelKind>(
  binding: PiFamilyBinding,
  kind: K,
): binding is Extract<PiFamilyBinding, Readonly<{ endpoint: EndpointOf<K> }>> {
  return PROTOCOLS[binding.endpoint].kind === kind
}
export interface PiFamilyContributions<B extends PiFamilyBinding = PiFamilyBinding> {
  acquire(
    supplier: Supplier,
    signal: AbortSignal,
    by?: 'adoption' | 'name',
  ): Promise<Outcome<B, TransportFailure>>
}

export function chatBindingsOf(families: PiFamilyContributions): Readonly<{
  acquire(
    supplier: Supplier,
    signal: AbortSignal,
  ): Promise<Outcome<PiChatBinding, TransportFailure>>
}> {
  return {
    async acquire(supplier, signal) {
      const acquired = await families.acquire(supplier, signal)
      if (!('ok' in acquired)) return acquired
      const binding = acquired.ok
      if (isBindingOf(binding, 'llm')) return { ok: binding }
      await binding.release()
      return { failure: { kind: 'unsupported', field: 'supplier', adapter: binding.adoption } }
    },
  }
}
