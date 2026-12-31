import { Service, type Context } from '@deepseek-ai/cordis'
import type {
  ConsumerRef,
  DurableEvidence,
  ModelCallId,
  ResultVersion,
} from '@omne-harness/model-contract'
import type {
  MigrationDescriptor,
  ParticipantDescriptor,
  ReadHandlerDescriptor,
} from '@omne-harness/sql-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'

type StorageMaterials = Readonly<{
  participants: readonly ParticipantDescriptor[]
  migrations: readonly MigrationDescriptor[]
  readHandlers: readonly ReadHandlerDescriptor[]
}>

/** A system component this plugin acts as, and what it asks to be allowed. Asking is not a grant: the deployment writes the grants where it lists the plugin. */
export type OfficialActor = Readonly<{ component: string; purposes: readonly string[] }>

export type OfficialTool = Readonly<{
  name: string
  /** Where the plugin puts it, under its name. */
  point: string
  package: string
  export: string
  capabilities: readonly string[]
  construction: Readonly<Record<string, unknown>>
}>

export type OfficialModelConsumer = Readonly<{
  owner: string
  /** The name its evidence is adopted under. */
  evidence: string
  /** The proof that a result reached this consumer; null when what was handed over is no such proof. */
  verify(
    given: Readonly<{
      call: ModelCallId
      result: ResultVersion
      consumer: ConsumerRef
      evidence: Readonly<{ kind: string; completion?: DurableEvidence }>
    }>,
  ): Promise<DurableEvidence | null>
  ofSession: boolean
}>

/** What must be read before anything of a plugin runs: data, and functions that load what they need when they are asked. Every process of the deployment reads it, so it brings no code of the domain with it. */
export type OfficialDeclares = Readonly<{
  /** The package of the plugin. Those of its tools are found from there. */
  package: string
  storage?(): Promise<StorageMaterials>
  actors?: readonly OfficialActor[]
  tools?: readonly OfficialTool[]
  modelConsumers?: readonly OfficialModelConsumer[]
}>

export type BindOfficialTool = (
  ctx: Context,
  call: CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>,
  scope: ToolExecutionScope,
) => ToolExecutionScope

/** Lends the tool what the card of a call is written from, under the signal of that one description; what is given back takes it away. */
export type LendOfficialTool = (
  ctx: Context,
  input: Readonly<{ principal: unknown; tenant: TenantId; signal: AbortSignal }>,
) => () => void

/** Where an official plugin puts a tool it declares: the tool is of the release only while it is put.
 * @owner packages/plugin/plugin-official */
export abstract class OfficialToolsService extends Service {
  static readonly provide = 'officialTools'
  constructor(ctx: Context) {
    super(ctx, OfficialToolsService.provide)
  }
  abstract bring(name: string, bind: BindOfficialTool, lend?: LendOfficialTool): void
}
export const officialToolsKey = OfficialToolsService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    officialTools: OfficialToolsService
  }
}
