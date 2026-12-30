import type { Outcome } from '@omne-harness/operation-result'
import type { OrganizationId, TenantId } from '@omne-harness/legal-identity'
import { judgeMediaType, type Modality } from '@omne-harness/modality'
import type { ContentBlock, ContentReference } from '@omne-harness/content-block'
import type { Message, MessageId } from '@omne-harness/message'
import type { JsonValue } from '@omne-harness/json-text'
import type {
  Access,
  Adoption,
  LlmModelRequest,
  LlmRequest,
  ModelCallId,
  ModelOperationId,
  Parameter,
  ReasoningEffort,
  Revision,
  Supplier,
  ToolDeclaration,
} from './root.ts'
import { REASONING_EFFORTS } from './root.ts'
import type { ModelKind } from './model-kind.ts'
import type { DurableEvidence, Reply } from './result.ts'
import type { CommitQuery, TransportFailure } from './provider-protocol.ts'
import type { ModelCountingBasis, TokenizerDefinition } from './tokenizer.ts'
import type { DeclaredChange, FollowUp } from './cache-account.ts'
import type { GenerationGuide } from './generation-guide.ts'
import type { EmbeddingForm, EmbeddingPurpose } from './embedding-call.ts'

export type ModelModality = Extract<Modality, 'text' | 'image' | 'voice'>
export type ProfileScope =
  | Readonly<{ kind: 'factory' }>
  | Readonly<{ kind: 'organization'; organization: OrganizationId }>
  | Readonly<{ kind: 'tenant'; tenant: TenantId }>
export type ProfileIdentity = Readonly<{ scope: ProfileScope; kind: ModelKind; route: string }>
export const LIMIT_METRICS = [
  'image-bytes',
  'image-count',
  'request-bytes',
  'voice-bytes',
  'voice-duration-ms',
  'file-bytes',
] as const
export type LimitMetric = (typeof LIMIT_METRICS)[number]
export const OVER_LIMIT_METRICS = ['context-tokens', 'input-tokens', ...LIMIT_METRICS] as const
export type UpstreamLimit =
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'finite'; amount: string; source: Adoption }>
  | Readonly<{ kind: 'unlimited' | 'not-applicable'; source: Adoption }>
export type ModelLimit = Readonly<{
  metric: LimitMetric
  provided: string
  upstream: readonly Readonly<{ supplier: Adoption; limit: UpstreamLimit }>[]
}>
export type TokenLimit = Omit<ModelLimit, 'metric'>
export type ContextLimits = Readonly<{
  window: TokenLimit
  input: TokenLimit | null
  output: TokenLimit
  compactionTriggerPercent: string
}>
export type ForeignThinking = 'omit' | 'text' | 'adapter'
export type ProfileReplay = Readonly<{
  produces?: string
  accepts?: readonly string[]
  foreignThinking?: ForeignThinking
}>
export type ReplayDeclaration = Readonly<{
  produces: string
  accepts: readonly string[]
  foreignThinking: ForeignThinking
}>
export type ProfileSupplier = Omit<Supplier, 'credential'> & Readonly<{ replay?: ProfileReplay }>
export function supportedReasoningEfforts(
  definition: Pick<LlmProfile, 'reasoningEfforts'>,
): readonly ReasoningEffort[] {
  return REASONING_EFFORTS.filter(level => definition.reasoningEfforts?.includes(level) === true)
}
export function reasoningEffortOf(
  chosen: ReasoningEffort | undefined,
  preferred: ReasoningEffort | undefined,
): Parameter | undefined {
  if (chosen !== undefined) return { kind: 'reasoning-effort', value: chosen, scale: 'unified' }
  if (preferred === undefined) return undefined
  return { kind: 'reasoning-effort', value: preferred, scale: 'unified', basis: 'preference' }
}
export type ProfileCommon = Readonly<{
  suppliers: readonly [ProfileSupplier, ...ProfileSupplier[]]
  fallback: boolean
  input: readonly [ModelModality, ...ModelModality[]]
  output: readonly [ModelModality, ...ModelModality[]]
  retryPolicy: Adoption
}>
export type LlmProfile = Readonly<{
  kind: 'llm'
  fileTypes?: readonly string[]
  context: ContextLimits
  limits: readonly ModelLimit[]
  parameters: readonly Parameter[]
  reasoningEfforts?: readonly ReasoningEffort[]
  batch?: true
  representation: Adoption
  meter: Adoption
}>
export type DecisionsProfile = Readonly<{ kind: 'decisions'; maxQuestions: string | null }>
export type LiveLimits = Readonly<{
  instructionsTokens: string
  historyMessages: string
  historyTokens: string
  commandTokens: string
}>
export type LiveCounting = Readonly<{ tokenizer: TokenizerDefinition; perMessage: string }>
export type LiveMediaVia = 'link' | 'direct'
export type LiveProfile = Readonly<{
  kind: 'live'
  media: readonly [LiveMediaVia, ...LiveMediaVia[]]
  voices: readonly string[]
  audioFormats: readonly [string, ...string[]]
  maxSessionSeconds: string | null
  limits: LiveLimits
  counting: LiveCounting
  asks?: true
}>
export const GENERATION_PARAMETERS = [
  'prompt',
  'text',
  'negativePrompt',
  'count',
  'aspectRatio',
  'resolution',
  'durationSeconds',
  'quality',
  'audio',
  'voice',
  'language',
  'lyrics',
  'seed',
  'images',
  'firstFrame',
  'lastFrame',
  'videos',
  'audios',
  'sourceVideo',
  'sourceAudio',
] as const
export type GenerationParameterName = (typeof GENERATION_PARAMETERS)[number] | `x-${string}`
const OWN_NAME = /^x-[a-z][A-Za-z]*$/u
export const isGenerationParameterName = (value: unknown): value is GenerationParameterName =>
  GENERATION_PARAMETERS.some(name => name === value) ||
  (typeof value === 'string' && OWN_NAME.test(value))
export type GenerationMediaModality = Exclude<Modality, 'text'>
export const GENERATION_MEDIA: Readonly<
  Partial<Record<GenerationParameterName, GenerationMediaModality>>
> = Object.freeze({
  images: 'image',
  firstFrame: 'image',
  lastFrame: 'image',
  videos: 'video',
  audios: 'voice',
  sourceVideo: 'video',
  sourceAudio: 'voice',
})
export const GENERATION_SOURCES: readonly GenerationParameterName[] = ['sourceVideo', 'sourceAudio']
export type GenerationValueRule =
  | Readonly<{
      kind: 'text'
      maxLength: string
      minLength?: string
      otherMaxLength?: string
    }>
  | Readonly<{ kind: 'integer'; min: string; max: string }>
  | Readonly<{ kind: 'decimal'; min: string; max: string }>
  | Readonly<{ kind: 'pairs'; maxLength: string }>
  | Readonly<{ kind: 'choice'; values: readonly [string, ...string[]] }>
  | Readonly<{ kind: 'switch' }>
  | Readonly<{
      kind: 'media'
      modality: GenerationMediaModality
      max: string
      maxBytes: string
      mediaTypes: readonly [string, ...string[]]
    }>
export type GenerationParameterNames = readonly [
  GenerationParameterName,
  ...GenerationParameterName[],
]
export type GenerationRule =
  | Readonly<{ kind: 'apart'; one: GenerationParameterNames; other: GenerationParameterNames }>
  | Readonly<{ kind: 'needs'; given: GenerationParameterName; also: GenerationParameterName }>
  | Readonly<{ kind: 'some'; of: GenerationParameterNames }>
  | Readonly<{
      kind: 'when'
      given: GenerationParameterName
      is: string
      limits: GenerationParameterName
      among: readonly [string, ...string[]]
    }>
export type GenerationParameterDeclaration = Readonly<{
  name: GenerationParameterName
  required: boolean
  value: GenerationValueRule
}>
export type GenerationOutput = 'text' | GenerationMediaOutput
export type GenerationMediaOutput = 'image' | 'video' | 'voice'
export const GENERATION_OUTPUTS: readonly GenerationOutput[] = ['text', 'image', 'video', 'voice']
export type GenerationProfile = Readonly<{
  kind: 'generation'
  input: readonly [Modality, ...Modality[]]
  output: readonly [GenerationOutput]
  parameters: readonly GenerationParameterDeclaration[]
  rules?: readonly GenerationRule[]
  inlineBytes?: string
  maxProducts: string
  usageUnit?: string
  deadlineMs?: string
}>

export function generationInputOf(
  parameters: readonly GenerationParameterDeclaration[],
): readonly [Modality, ...Modality[]] {
  const media = new Set(
    parameters.flatMap(({ value }) => (value.kind === 'media' ? [value.modality] : [])),
  )
  return ['text', ...(['image', 'voice', 'video'] as const).filter(each => media.has(each))]
}
type ReadingLimits = Readonly<{
  input: readonly [Modality, ...Modality[]]
  /** Media types of no modality it takes too. */
  fileTypes?: readonly string[]
  /** What becomes of an item over its limit: refused, or cut where the result does not show it. */
  overlong: 'refused' | 'cut'
}>
export type EmbeddingProfile = ReadingLimits &
  Readonly<{
    kind: 'embedding'
    /** How long a vector may be, the length of its own accord first. */
    dimensions: readonly [string, ...string[]]
    purposes: readonly EmbeddingPurpose[]
    /** It places nothing before it is told what for. */
    needsPurpose?: true
    forms: readonly [EmbeddingForm, ...EmbeddingForm[]]
    /** Models whose vectors may be compared name the same space. */
    space: string
    maxItems: string
    maxItemTokens: string
    /** Several parts of an item give one vector. */
    fuses?: true
    /** Items may be pieces of documents, each read with the rest of its own in view: of one a call, or of several. */
    documents?: 'one' | 'several'
    /** An item that is a file goes in a call by itself. */
    filesAlone?: true
    /** Items of text and items of media go in calls apart. */
    textApart?: true
  }>
export type RerankProfile = ReadingLimits &
  Readonly<{
    kind: 'rerank'
    query: readonly [Modality, ...Modality[]]
    maxDocuments: string
    maxDocumentTokens: string
    fuses?: true
    instructions?: true
    /** Where its scores lie: for a reader, never to compare two calls by. */
    scores: 'zero-to-one' | 'any'
  }>
export type ProfileKind = ModelKind
export type ModelProfileDefinition<K extends ProfileKind = ProfileKind> = Readonly<{
  llm: ProfileCommon & LlmProfile
  decisions: ProfileCommon & DecisionsProfile
  live: ProfileCommon & LiveProfile
  generation: Omit<ProfileCommon, 'output' | 'input'> & GenerationProfile
  embedding: Omit<ProfileCommon, 'output' | 'input'> & EmbeddingProfile
  rerank: Omit<ProfileCommon, 'output' | 'input'> & RerankProfile
}>[K]
export type ModelProfile<K extends ProfileKind = ProfileKind> = Readonly<{
  identity: ProfileIdentity
  adoption: Adoption
  revision: Revision
  updatedAt: string
  availability: 'active' | 'withdrawn'
  definition: ModelProfileDefinition<K>
}>
export function isProfileOf<K extends ProfileKind>(
  profile: ModelProfile,
  kind: K,
): profile is ModelProfile<K> {
  return profile.definition.kind === kind
}
export type ModalityRequirement = Readonly<{
  modalities: readonly [Modality, ...Modality[]]
  fileTypes?: readonly string[]
  source: DurableEvidence
}>

/** The byte limit one medium is held to: its modality's, or the file one for any other type. */
export function mediaLimitMetric(mediaType: string): 'image-bytes' | 'voice-bytes' | 'file-bytes' {
  const judged = judgeMediaType(mediaType)
  const modality = 'ok' in judged ? judged.ok.modality : null
  return modality === 'image' ? 'image-bytes' : modality === 'voice' ? 'voice-bytes' : 'file-bytes'
}

export function isNativeFileType(value: string): boolean {
  const judged = judgeMediaType(value)
  return 'ok' in judged && judged.ok.mediaType === value && judged.ok.modality === null
}

export type ModelNeed<K extends ProfileKind = ProfileKind> = Readonly<{
  kind: K
  modalities?: Readonly<{ input?: readonly Modality[]; output?: readonly Modality[] }>
  fileTypes?: readonly string[]
  source: DurableEvidence
}>

export function chatNeedOf(content: ModalityRequirement): ModelNeed<'llm'> {
  const { modalities, fileTypes, source } = content
  return {
    kind: 'llm',
    modalities: { input: modalities },
    ...(fileTypes === undefined ? {} : { fileTypes }),
    source,
  }
}

/** Whether a profile meets a need: it takes and gives every modality asked, and takes the file types natively. */
export function meetsNeed(definition: ModelProfileDefinition, need: ModelNeed): boolean {
  if (definition.kind !== need.kind) return false
  const natively = 'fileTypes' in definition ? definition.fileTypes : undefined
  const given = 'output' in definition ? definition.output : []
  return (
    holdsAll(definition.input, need.modalities?.input) &&
    holdsAll(given, need.modalities?.output) &&
    holdsAll(natively, need.fileTypes)
  )
}

const holdsAll = (held: readonly string[] | undefined, asked: readonly string[] | undefined) =>
  asked === undefined || asked.every(item => held?.includes(item) === true)
export type ProfileResolution<K extends ProfileKind = ProfileKind> =
  | Readonly<{
      kind: 'resolved'
      profile: ModelProfile<K>
      source: DurableEvidence
      selectable: boolean
      reasons: readonly ('modality' | 'locked' | 'scope' | 'not-enabled')[]
      credential: 'available' | 'missing' | 'unreadable' | 'unavailable'
      shadowed: readonly Adoption[]
      /** The effort the tenant set for this model; the request takes it when the session chose none. */
      defaultReasoningEffort?: ReasoningEffort
      guide?: GenerationGuide
    }>
  | Readonly<{ kind: 'absent'; reason: 'unknown-name' | 'withdrawn' | 'excluded' }>
export type ModelChoices<K extends ProfileKind = ProfileKind> = Readonly<{
  choices: readonly ProfileResolution<K>[]
  selected: Readonly<{ route: string; resolution: ProfileResolution<K> }> | null
  source: DurableEvidence
}>
export type ProfileListInput<P, K extends ProfileKind = ProfileKind> = Access<P> &
  Readonly<{ selected: string | null; required: ModelNeed<K> }>
export type ProfileResolveInput<P, K extends ProfileKind = ProfileKind> = Access<P> &
  Readonly<{ route: string; required: ModelNeed<K> }>
export interface ModelProfiles<P> {
  list<K extends ProfileKind>(input: ProfileListInput<P, K>): Reply<ModelChoices<K>>
  resolve<K extends ProfileKind>(input: ProfileResolveInput<P, K>): Reply<ProfileResolution<K>>
}
export type ProfileChange =
  | Readonly<{ kind: 'create'; identity: ProfileIdentity; definition: ModelProfileDefinition }>
  | Readonly<{
      kind: 'revise'
      identity: ProfileIdentity
      expected: Revision
      definition: ModelProfileDefinition
    }>
  | Readonly<{ kind: 'withdraw' | 'restore'; identity: ProfileIdentity; expected: Revision }>
export interface ModelProfileMaintenance<P> {
  change(
    input: Access<P> &
      Readonly<{
        operation: ModelOperationId
        change: ProfileChange
      }>,
  ): Reply<ModelProfile>
  inspect(
    input: Access<P> &
      Readonly<{
        operation: ModelOperationId
      }>,
  ): Reply<CommitQuery<ModelProfile>>
}
export type ParameterAdoption = Readonly<{
  supplier: Adoption
  applied: Parameter
  origin:
    | Readonly<{ kind: 'explicit'; requested: Parameter; source: Adoption }>
    | Readonly<{ kind: 'default'; source: Adoption }>
}>
export type Measurement =
  | Readonly<{ kind: 'exact' | 'upper-bound'; amount: string; method: Adoption }>
  | Readonly<{
      kind: 'estimate'
      amount: string
      margin: string
      method: Adoption
      marginSource: Adoption
    }>
export type BudgetCheck = Readonly<{
  supplier: Adoption
  metric: 'input-tokens' | LimitMetric
  subject: string
  measurement: Measurement
  limit: string
  constraint: Readonly<{ profile: Adoption; upstream: UpstreamLimit }>
}>
export type AnchorMiss =
  | 'not-declared'
  | 'call-unreadable'
  | 'facts-unavailable'
  | 'messages-unrecorded'
  | 'supplier-changed'
  | 'representation-changed'
  | 'not-a-prefix'
  | 'usage-unknown'
  | 'units-missing'
  | 'continuation-shrank'
export type OutputWithheld =
  | 'source-missing'
  | 'source-unreadable'
  | 'source-unavailable'
  | 'output-unknown'
  | 'reasoning-exceeds-output'
  | 'supplier-changed'
export type MeterCalibration = Readonly<{
  anchor: Readonly<{ covered: readonly MessageId[]; inputTotal: string }> | null
  outputs: readonly (Readonly<{ message: MessageId }> &
    (
      | Readonly<{ kind: 'known'; outputTokens: string }>
      | Readonly<{ kind: 'withheld'; reason: OutputWithheld }>
    ))[]
}>
export type CalibrationReport = Readonly<{
  anchor: Readonly<{ kind: 'hit' }> | Readonly<{ kind: 'miss'; reason: AnchorMiss }>
}>
export type ContinuedEntryFacts = Readonly<{ alive: boolean | null; quietMs: number | null }>
export type RequestBudget = Readonly<{
  inputDigest: string
  checks: readonly BudgetCheck[]
  counting: readonly [ModelCountingBasis, ...ModelCountingBasis[]]
  calibration?: CalibrationReport
  continued?: ContinuedEntryFacts
}> &
  (
    | Readonly<{ kind: 'complete' }>
    | Readonly<{
        kind: 'deferred-media'
        references: readonly [ContentReference, ...ContentReference[]]
      }>
  )
export type AssembledContent = Readonly<{
  system: readonly ContentBlock[]
  messages: readonly Message[]
  tools: readonly ToolDeclaration[]
  toolChoice: LlmRequest['toolChoice']
  parameters: readonly Parameter[]
  replay?: 'off'
  representation: Adoption
  source: Adoption
}>
export type AssembledModelInput = AssembledContent &
  Readonly<{
    followUp: FollowUp
    change: DeclaredChange
    continues: ModelCallId | null
  }>
export function assembledContent(input: AssembledContent): AssembledContent {
  const { system, messages, tools, toolChoice, parameters, replay, representation, source } = input
  return Object.freeze({
    system,
    messages,
    tools,
    toolChoice,
    parameters,
    ...(replay === undefined ? {} : { replay }),
    representation,
    source,
  })
}
export interface ModelRequestPreparation<P> {
  prepare(
    input: Access<P> &
      Readonly<{
        profile: ModelProfile<'llm'>
        required: ModalityRequirement
        assembled: AssembledModelInput
      }>,
  ): Reply<LlmModelRequest>
}
export type MediaMeasurementFact = Readonly<{
  reference: ContentReference
  bytes: string
  mediaType: string
}> &
  (
    | Readonly<{ kind: 'image'; widthPixels: string; heightPixels: string }>
    | Readonly<{ kind: 'voice'; durationMs: string; sampleRate: string; channels: string }>
    | Readonly<{ kind: 'file' }>
  )
export type MeterRepresentation = Readonly<{
  adoption: Adoption
  tokenInput: JsonValue
  media: readonly MediaMeasurementFact[]
  units?: readonly (MessageId | null)[]
}> &
  (
    | Readonly<{
        kind: 'pending-media'
        references: readonly [ContentReference, ...ContentReference[]]
      }>
    | Readonly<{ kind: 'materialized'; requestBytes: string }>
  )
export interface ModelInputMeter {
  readonly basis: ModelCountingBasis
  measure(
    input: Readonly<{
      profile: Adoption
      supplier: ProfileSupplier
      context: ContextLimits
      limits: readonly ModelLimit[]
      assembled: AssembledContent
      parameters: readonly ParameterAdoption[]
      representation: MeterRepresentation
    }>,
  ): Promise<Outcome<RequestBudget, TransportFailure>>
}
export interface CalibratedInputMeter extends ModelInputMeter {
  measureCalibrated(
    input: Parameters<ModelInputMeter['measure']>[0],
    calibration: MeterCalibration,
  ): Promise<Outcome<RequestBudget, TransportFailure>>
}
export type ReplayTreatment = Readonly<{
  index: number
  message: MessageId
}> &
  (
    | Readonly<{
        continuable: true
        carry: readonly number[]
        thinking: 'native'
      }>
    | Readonly<{
        continuable: false
        omit: readonly number[]
        thinking: ForeignThinking
      }>
  )
/** Why a reasoning state was left out; never its payload. */
export type ReplayOmission =
  | 'scope'
  | 'format'
  | 'unaccepted'
  | 'no-prefix'
  | 'prefix-history'
  | 'prefix-system'
  | 'prefix-tools'
  | 'prefix-projection'
export type ReplayDiagnostic = Readonly<{
  message: MessageId
  scope: string
  format: string
  omittedParts: number
  reason: ReplayOmission
}>
/** Whether the reasoning state of the receiver holds only on the prefix it was produced on. */
export type ReplayBinding = 'prefix' | 'none'
export type ReplayProjectionInput = Readonly<{
  messages: readonly Message[]
  declaration: ReplayDeclaration
  formats: ReadonlySet<string>
  off: boolean
  unaccepted: ReadonlySet<MessageId>
  omitted?: (block: unknown) => boolean
  system: unknown
  tools: unknown
  binding: ReplayBinding
}>
export type ReplayProjection = Readonly<{
  treatments: readonly ReplayTreatment[]
  diagnostics: readonly ReplayDiagnostic[]
  /** The prefix of the whole request: a reply produced by it records this in its replay mark. */
  prefix: string
}>
