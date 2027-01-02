import type { SettingsDefinitionRef, SettingsState, SettingsTarget } from './commands.ts'
import type { SettingsSourceDescriptor } from './sources.ts'
import type { SettingDefinitions } from './schema.ts'

export type SettingsFailure = Readonly<{
  kind: 'rejected'
  reason:
    | 'invalid_input'
    | 'limit_exceeded'
    | 'forbidden'
    | 'unavailable'
    | 'basis_changed'
    | 'revision_conflict'
    | 'definition_changed'
    | 'locked'
    | 'incompatible'
    | 'unsupported'
    | 'operation_conflict'
    | 'closing'
  /** What the dependency said, for a diagnostic; the reason decides. */
  diagnostic?: string | undefined
}>
export type SettingsGrant = Readonly<{
  sourceId: string
  actions: readonly ('set' | 'clear' | 'lock' | 'unlock')[]
}>
export type SettingsTargetView = Readonly<{
  target: SettingsTarget
  /** The asset of an asset target, by its holding at the moment of the capture; an independent target has none. */
  asset?: Readonly<{ category: string; name: string }>
  enabled: boolean
  sources: readonly SettingsSourceDescriptor[]
  definitionRef: SettingsDefinitionRef
  definition: SettingDefinitions
  state: SettingsState
  grants: readonly SettingsGrant[]
}>
/** Why what is stored for a target is not in force under the declaration of now. */
export type SettingsUnsettledReason = Extract<
  SettingsFailure['reason'],
  'definition_changed' | 'basis_changed' | 'incompatible'
>
/** A target whose stored values do not stand under its declaration of now: it is told of, and it gives no value. */
export type SettingsUnsettledView = Omit<SettingsTargetView, 'state'> &
  Readonly<{
    state?: undefined
    unsettled: Readonly<{ reason: SettingsUnsettledReason; stored: SettingsState }>
  }>
export type SettingsPageKey = readonly [string, string, ...string[]]
export type SettingsPageRequest = Readonly<{
  kind: SettingsTarget['kind']
  categories?: readonly string[]
  after: SettingsPageKey | null
  inclusive?: true
  limit: number
}>
export type SettingsViewRequest = Readonly<{
  deploymentRef: string
  mode: 'management' | 'runtime'
  targets: readonly SettingsTarget[]
  selectionRef: string | null
  page?: SettingsPageRequest
}>
/** In the order of keys: category and name of an asset; provider and definition of an independent target, with the holding that brought it. `next` is null after the last, `extent` is another as soon as a target of the kind comes or goes. */
export type SettingsPage = Readonly<{ next: SettingsPageKey | null; extent: string }>
export type SettingsBasis = Readonly<{
  scopeKey: string
  revision: string
  /** Each target by itself: one that is unsettled takes nothing from the others. */
  views: readonly (SettingsTargetView | SettingsUnsettledView)[]
  completeness: 'complete' | 'partial'
  unavailableProviders: readonly string[]
  page?: SettingsPage
}>
export interface SettingsReadPort<Context> {
  read(context: Context, request: SettingsViewRequest): Promise<SettingsBasis | SettingsFailure>
}
export type SettingsOperation = Readonly<{
  kind: 'committed'
  operationId: string
  revision: number
  changed: boolean
}>
export type SettingsCommitResult =
  | SettingsOperation
  | SettingsFailure
  | Readonly<{ kind: 'unknown'; operationId: string }>
export type SettingsOperationResult = SettingsCommitResult | Readonly<{ kind: 'not_found' }>
export type SettingsChangePage = Readonly<{
  kind: 'changes'
  changes: readonly (
    | Readonly<{
        kind: 'value'
        revision: number
        operationId: string
        itemId: string
        sourceId: string
      }>
    | Readonly<{ kind: 'rebase'; revision: number; operationId: string }>
  )[]
  nextRevision: number | null
}>
