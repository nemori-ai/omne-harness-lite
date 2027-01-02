import type { FilesScope } from '@omne-harness/execution-environment-contract'
import type { JsonValue } from '@omne-harness/json-text'
import type { OrganizationId, TenantId, WorkspaceId } from '@omne-harness/legal-identity'
import type { Modality } from '@omne-harness/modality'
import type { ScopeRef } from '@omne-harness/runtime-context-contract'
import type { SchemaRef } from '@omne-harness/schema-provider'
import type { ToolDeclarations } from './authoring.ts'
import type { ToolCallLabel } from './call-label.ts'
import type { CommandCallEncoding } from './command-call.ts'
import type { Adoption, ConsumerRef, DurableEvidence } from './identity.ts'

export type ParameterContract = Readonly<{
  schema: JsonValue
  vocabulary: Adoption
  descriptions: readonly Readonly<{ path: string; text: string }>[]
}>
export type ToolSchemaIdentity = Readonly<{
  id: string
  revision: string
  digest: string
}>
export type ToolValueSchema<T> = Readonly<{
  identity: ToolSchemaIdentity
  ref: SchemaRef<T>
  maxBytes: number
}>
export type ToolProgramDeclaration =
  | Readonly<{ kind: 'none' }>
  | Readonly<{
      kind: 'json'
      contract: Adoption
      schema: ToolSchemaIdentity
      definition: ParameterContract
      maxBytes: number
      external: boolean
    }>
export type ToolPublishedSchema = Readonly<{
  identity: ToolSchemaIdentity
  definition: ParameterContract
}>
export type ToolBodyDeclaration =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'text'; codec: Adoption }>
  | Readonly<{ kind: 'json-document'; codec: Adoption; document: ToolPublishedSchema }>
  | Readonly<{ kind: 'json-lines'; codec: Adoption; record: ToolPublishedSchema }>
export type ToolOffloadingDeclaration = Readonly<{
  inline: Readonly<{ kind: 'system' }> | Readonly<{ kind: 'bounded'; maxInlineUtf8Bytes: number }>
  retention: Readonly<{ kind: 'system' }> | Readonly<{ kind: 'bounded'; maxRetentionMs: number }>
  preview?:
    | Readonly<{ kind: 'system' }>
    | Readonly<{ kind: 'bounded'; maxPreviewUtf8Bytes: number }>
}>
export type ToolReturnDeclaration = Readonly<{
  program: ToolProgramDeclaration
  body: ToolBodyDeclaration
  offloading: ToolOffloadingDeclaration
}> &
  (
    | Readonly<{
        kind: 'ordinary'
        value: Readonly<{ kind: 'encoded-value'; codec: Adoption; value: ToolPublishedSchema }>
      }>
    | Readonly<{
        kind: 'structured'
        value: Readonly<{ kind: 'tool-result'; contract: Adoption }>
      }>
  )
export type ToolAssetVersion = Readonly<{ name: string; adoption: Adoption }>
export type ToolGovernance = Readonly<{
  asset: ToolAssetVersion
  requiredCapabilities: readonly string[]
  programmable?: boolean
}>
/** Background unless the call gives one of `unless`; with `start: 'launch'` every call starts there. `afterMs`: how long a call stays in front before it goes there, for a tool that has no setting of it. */
export type ToolCommandBackground = Readonly<{
  unless: readonly string[]
  start?: 'launch'
  afterMs?: number
}>
export type ToolProgramAccess =
  | Readonly<{ kind: 'open'; unless: readonly string[] }>
  | Readonly<{ kind: 'closed' }>
export type ToolGateDefault = 'deny' | 'ask' | 'auto'
export type ToolGateCeiling = 'ask' | 'deny'
export type ToolGate = Readonly<{
  id: string
  title: string
  default: ToolGateDefault
  ceiling?: ToolGateCeiling
  targeted?: true
  known?: readonly string[]
  on?: Readonly<{ layers: readonly string[]; without?: string }>
  refusedFor?: 'session'
  outside?: true
}>
/** The kind of a typed release detail, with its major version, and the JSON Schema of its value. */
export type ToolCommandReleaseDetail = Readonly<{ kind: string; schema: JsonValue }>
export type ToolGateSelection = Readonly<{
  field: string
  cases: readonly Readonly<{ value: string; gate: string }>[]
  /** Any other text there; a call that leaves the field out then comes to `otherwise`. */
  given?: string
  otherwise?: string
}>
export type ToolCommandRelease =
  | Readonly<{
      gate: string | null
      under?: string
      detail?: ToolCommandReleaseDetail
      target?: true
    }>
  | Readonly<{
      gates: readonly string[]
      select: ToolGateSelection
      under?: string
      detail?: ToolCommandReleaseDetail
      target?: true
    }>
export type ToolCommandDeclaration = Readonly<{
  name: string
  summary: string
  parameters:
    | Readonly<{ kind: 'declared'; value: ParameterContract }>
    | Readonly<{ kind: 'executor-owned' }>
  returns: ToolReturnDeclaration
  background?: ToolCommandBackground
  program?: ToolProgramAccess
  release?: ToolCommandRelease
  modalities?: readonly Modality[]
  slices?: boolean
  conditions?: ToolCallConditions
  readOnly?: boolean
  consequence?: ToolConsequence
  carries?: boolean
}>
export type ToolCallConditions = readonly string[]
export type ToolConsequence = 'lasting' | 'grave'
export type ToolImplementationShape =
  | Readonly<{
      kind: 'function'
      parameters: ParameterContract
      returns: ToolReturnDeclaration
      program?: ToolProgramAccess
      conditions?: ToolCallConditions
      readOnly?: boolean
      consequence?: ToolConsequence
      connects?: readonly string[]
    }>
  | Readonly<{
      kind: 'commands'
      encoding: CommandCallEncoding
      commands: readonly ToolCommandDeclaration[]
      guide?: string
      gates?: readonly ToolGate[]
    }>
export type ToolImplementationFacts = Readonly<{
  implements: ToolImplementationShape
  description: string
  backgroundAllowed: boolean
  declarations: ToolDeclarations
}>
export type ToolDefinition = Readonly<{
  adoption: Adoption
  name: string
  description: string
  requiredCapabilities: readonly string[]
  backgroundAllowed: boolean
  programmable?: boolean
  declarations: ToolDeclarations
}> &
  ToolImplementationShape
export type SourceLayer =
  | Readonly<{ kind: 'official' }>
  | Readonly<{ kind: 'organization'; organization: OrganizationId }>
  | Readonly<{ kind: 'tenant'; tenant: TenantId }>
  | Readonly<{ kind: 'workspace'; workspace: WorkspaceId }>
export type ToolAvailability =
  | Readonly<{
      kind: 'available'
      definition: ToolDefinition
      executor: Adoption
      layer: SourceLayer
    }>
  | Readonly<{ kind: 'known-unavailable'; definition: ToolDefinition; reason: string }>
export type ToolAvailabilityReference =
  | Readonly<{
      kind: 'available'
      definition: Adoption
      name: string
      executor: Adoption
      layer: SourceLayer
    }>
  | Readonly<{ kind: 'known-unavailable'; definition: Adoption; name: string; reason: string }>
export type ToolArgumentsDigest = Readonly<{ digest: string; bytes: number }>
export type ToolArguments = Readonly<{
  original: string | ToolArgumentsDigest
  effective: string
  complete: boolean
}>
export type ResourceScope = Readonly<{ owner: string; key: string; grant: DurableEvidence }>
export type ToolInvocation = Readonly<{
  kind: 'direct' | 'programmatic'
  source: DurableEvidence
}>
export type ToolEnvironmentDeclaration = Readonly<{ adoption: Adoption; value: JsonValue }>
export type ToolCallRoot = Readonly<{
  path: string
  workspace: Readonly<{ id: WorkspaceId; instance: string; root: string }> | null
  files?: FilesScope
  source?: string
}>
/** Where a call works by default, the directories attached to its session, and the files it may touch (see `pinnedFiles`). The root of an instance, not what is attached of it, tells whose a file is. The `files` of a root are what a call may touch because of it, left out all of them; `source` is what the kind of a root of no workspace is asked by. Without a path nothing is where it would work by default, and `why` says so: only what names an absolute path is done. `sealed`: it works for people who are not its tenant, so nothing is opened or saved by a reference alone, which only tells whose a medium is. */
export type ToolCallDirectory =
  | Readonly<{
      path: string
      roots: readonly ToolCallRoot[]
      generation?: string
      files?: FilesScope
      sealed?: true
    }>
  | Readonly<{
      path: null
      why: string
      roots: readonly ToolCallRoot[]
      generation?: string
      files: FilesScope
      sealed?: true
    }>
export type ToolCallFields = Readonly<{
  command: string | null
  arguments: ToolArguments
  /** How a person and the model recognise the call. No admission, permission or approval reads it. */
  label: ToolCallLabel
  settings: Adoption
  context: Adoption
  workspace: WorkspaceId | null
  /** Given by the request source when the call is accepted; it does not change afterwards. */
  directory?: ToolCallDirectory
  requesterScope: ScopeRef
  resources: readonly Adoption[]
  scope: ResourceScope
  consumer: ConsumerRef
  releaseTarget?: string
  course?: string
  batchDecision: DurableEvidence | null
  mode: 'foreground' | 'background'
  limits: Readonly<{
    concurrency: number | null
    scopeBudget: number | null
    foregroundMs: number | null
    backgroundAfterMs: number | null
  }>
}>
export type FixedToolRequest = ToolCallFields &
  Readonly<{ availability: ToolAvailability; invocation: ToolInvocation }>
export type ToolInvokeRequest = ToolCallFields &
  Readonly<{ availability: ToolAvailabilityReference }>
