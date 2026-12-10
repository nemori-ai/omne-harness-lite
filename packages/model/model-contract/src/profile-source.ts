import type { MessageId } from '@omne-harness/message'
import type { Access, ModelCallId, ReasoningEffort } from './root.ts'
import type { DurableEvidence, ModelFailure, Reply } from './result.ts'
import type { Supplier } from './root.ts'
import type { ContentBlock } from '@omne-harness/content-block'
import type {
  AssembledContent,
  MeterRepresentation,
  ModelInputMeter,
  ModelProfile,
  ParameterAdoption,
  ProfileScope,
} from './profile.ts'
import type { TransportFailure } from './provider-protocol.ts'
import type { Outcome } from '@omne-harness/operation-result'

export type ModelProfileSnapshot = Readonly<{
  precedence: readonly ProfileScope[]
  candidates: readonly Readonly<{
    profile: ModelProfile
    excluded: boolean
    locked: boolean
    credential: 'available' | 'missing' | 'unreadable' | 'unavailable'
    /** The effort the tenant set for this model, when the model supports it. */
    defaultReasoningEffort?: ReasoningEffort
  }>[]
  source: DurableEvidence
}>
export interface ModelProfileSource<P> {
  read(input: Access<P>): Reply<ModelProfileSnapshot>
}
export interface ModelRequestRules {
  /** `unfinished`: the content is measured only; more follows before a request is made of it, so how it ends is not judged. */
  plan(
    input: Readonly<{
      profile: ModelProfile<'llm'>
      supplier: Supplier
      assembled: AssembledContent
      unfinished?: true
    }>,
  ): Outcome<
    Readonly<{
      parameters: readonly ParameterAdoption[]
      representation: MeterRepresentation
    }>,
    TransportFailure
  >
  parameters?(
    input: Readonly<{
      profile: ModelProfile<'llm'>
      supplier: Supplier
      assembled: AssembledContent
    }>,
  ): Outcome<readonly ParameterAdoption[], TransportFailure>
}
export type ModelPreparationLease = Readonly<{
  bindings: readonly [
    Readonly<{
      supplier: Supplier
      rules: ModelRequestRules
      meter: ModelInputMeter
    }>,
    ...Readonly<{ supplier: Supplier; rules: ModelRequestRules; meter: ModelInputMeter }>[],
  ]
  release(): Promise<Readonly<{ failure?: Extract<ModelFailure, { kind: 'unavailable' }> }>>
}>
export type PreparationLineage = Readonly<{
  continues?: ModelCallId
  sources?: readonly Readonly<{ message: MessageId; call: ModelCallId }>[]
}>
/** What the cache entry a call left can still give: whether it lives now, the input that call reported, and its window. Each is null where it is not known. */
export type ContinuedEntryFacts = Readonly<{
  alive: boolean | null
  inputTokens: string | null
  window: string | null
}>
export interface ModelPreparationResources<P> {
  acquire(
    input: Access<P> & Readonly<{ profile: ModelProfile<'llm'>; lineage?: PreparationLineage }>,
  ): Reply<ModelPreparationLease>
  /** The entry of a call a request may continue; null where the call left no record that reads. */
  continued(input: Access<P> & Readonly<{ call: ModelCallId }>): Reply<ContinuedEntryFacts | null>
}
export interface ModelContentAuthority<P> {
  check(
    input: Access<P> &
      Readonly<{
        original: ContentBlock
        source: DurableEvidence
        origin: 'inbound' | 'model-output' | 'tool-output'
        signal: AbortSignal
      }>,
  ): Promise<
    Outcome<
      Readonly<{ treatment: 'human-only' | 'text' | 'tool-ref' | 'convertible' }>,
      ModelFailure | Readonly<{ kind: 'cancelled' }>
    >
  >
}
