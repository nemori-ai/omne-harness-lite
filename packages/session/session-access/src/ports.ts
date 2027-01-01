import type {
  AnswerOf,
  BodyOf,
  ChangeListener,
  LoginIdentity,
  Principal,
} from '@omne-harness/access-cordis-contract'
import type { TenantId, WorkspaceId } from '@omne-harness/legal-identity'
import type { JsonValue } from '@omne-harness/json-text'
import type { Outcome } from '@omne-harness/operation-result'
import type {
  Adoption,
  DeclarationChange,
  DurableEvidence,
  Modes,
  RunId,
  SavedModelSelection,
  SessionAccess,
  SessionFailure,
  SessionHistory,
  SessionId,
  SessionManagement,
  AttachedWorkspace,
  ListedWorkspace,
  NothingSelected,
  SelectedDrb,
  SelectedResource,
  SettingName,
  SessionWork,
  WorkSnapshot,
  WorkspaceAttachment,
} from '@omne-harness/session-contract'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import type { Language, Reworded, Snippet } from '@omne-harness/session-search'
import type { QueuedRequest } from './request-queue.ts'

export interface TargetTenantPrincipals {
  actingFor(
    login: LoginIdentity,
    tenant: string,
  ): Promise<{ readonly ok: Principal } | { readonly refused: 'denied' | 'basis-unavailable' }>
  resume(
    tenant: string,
    login: string,
  ): Promise<{ readonly ok: Principal } | { readonly refused: 'denied' | 'basis-unavailable' }>
}

export type JournalRecord =
  | (Readonly<{ kind: 'enqueued' }> & QueuedRequest)
  | Readonly<{ kind: 'left'; tenant: string; session: string; acceptId: string }>

export interface RequestJournal {
  readonly pending: readonly QueuedRequest[]
  append(record: JournalRecord): Promise<boolean>
  close(): Promise<void>
}

export type PrincipalFact = Readonly<{
  tenant: TenantId
  account: string
  login: string
}>

export interface PrincipalFacts {
  describe(principal: Principal): PrincipalFact | undefined
}

/** An item of either list; in the list of sessions not archived its archive fields are null. */
export type SessionListEntry = Extract<
  AnswerOf<SessionProtocol['operations']['list-archived-sessions']>,
  { outcome: 'succeeded' }
>['body']['sessions'][number]

export type SessionListPage = Readonly<{
  items: readonly SessionListEntry[]
  next: string | null
  completeness: 'complete' | 'partial'
  workspaces?: readonly ListedWorkspace[]
  moreWorkspaces?: true
}>

type ArchivedBody = BodyOf<SessionProtocol['operations']['list-archived-sessions']>
/** What both lists narrow by, as the protocol reads it: each one given, or null for any. */
export type ListFilters = Readonly<
  {
    [K in 'relation' | 'parent' | 'attendance' | 'definition' | 'workspace']-?: Exclude<
      ArchivedBody[K],
      undefined
    >
  } & { conversations: boolean }
>
type ListingInput = Readonly<{
  principal: Principal
  tenant: TenantId
  after: string | null
  limit: number
  filter: ListFilters
}>
/** The archived list's filters as the protocol reads them; the times are instants, not text. */
export type ArchiveFilters = Readonly<{
  [K in 'from' | 'to' | 'by' | 'titleContains']-?: Exclude<ArchivedBody[K], undefined>
}>
type ListingAnswer = Promise<
  | { readonly ok: SessionListPage }
  | { readonly refused: 'invalid' | 'denied' | 'basis-unavailable' }
>

export type SessionPlace = Readonly<{
  conversation: SessionId
  earlier: SessionId | null
  parent: SessionId | null
  title: string | null
}>

export interface SessionListChanges {
  subscribe(tenant: string, listener: ChangeListener): () => void
}

export interface SearchRewording {
  reword(
    input: Readonly<{
      principal: Principal
      tenant: TenantId
      text: string
      languages: readonly Language[]
    }>,
  ): Promise<Reworded | null>
}

export interface SearchRereading {
  reads(tenant: TenantId): Promise<number>
  reread(
    input: Readonly<{
      principal: Principal
      tenant: TenantId
      text: string
      passages: readonly Snippet[]
    }>,
  ): Promise<readonly number[] | null>
}

export interface SessionListing {
  list(
    input: ListingInput &
      Readonly<{ withWorkspaces: boolean; pinnedFirst?: true; titleContains?: string }>,
  ): ListingAnswer
  listArchived(input: ListingInput & ArchiveFilters): ListingAnswer
  place(
    input: Readonly<{ principal: Principal; tenant: TenantId; session: SessionId }>,
  ): Promise<{ readonly ok: SessionPlace } | { readonly refused: 'denied' | 'basis-unavailable' }>
}

export type PermissionModeReading =
  | Readonly<{ kind: 'read'; mode: Modes['permission']; revision: string }>
  | Readonly<{ kind: 'unavailable' }>

/** The permission mode in force for a session, with the permission revision it stands at. */
export interface SessionPermissionModes {
  read(access: SessionAccess<Principal>): Promise<PermissionModeReading>
}

type PermissionAssignment = Extract<DeclarationChange, { kind: 'permission-assignment' }>
export type SessionDenial = Readonly<{
  capabilityId: string
  enforcementKey: string
  title: string
  target?: string
  liftedBy: PermissionAssignment
}>
export interface SessionDenials {
  read(tenant: TenantId, work: WorkSnapshot): readonly SessionDenial[]
}

export type SessionAccessFaces = Readonly<{
  management: Pick<
    SessionManagement<Principal>,
    'create' | 'interrupt' | 'change' | 'recordCommand'
  >
  work: Pick<
    SessionWork<Principal>,
    | 'accept'
    | 'queryOperation'
    | 'cancelRun'
    | 'stopCall'
    | 'retryRun'
    | 'reloadSession'
    | 'compactSession'
    | 'withdrawInput'
    | 'takeBackInput'
    | 'readWaiting'
    | 'readPending'
    | 'readWaitingCalls'
    | 'readInputFate'
    | 'control'
    | 'readBackgroundCalls'
    | 'readModelSelection'
  >
  history: Pick<SessionHistory<Principal>, 'begin' | 'next' | 'readEntry'>
}>

export type HeldWorkingDirectory =
  | Readonly<{ state: 'default' | 'attached'; directory: string }>
  | Readonly<{
      state: 'drb'
      directory: string | null
      roots: readonly Readonly<{ member: string; directory: string }>[]
      reason: string | null
    }>
  | Readonly<{ state: 'unusable'; reason: string }>
  | Readonly<{ state: 'unread'; reason: string }>

export type AttachedNow = Readonly<{
  workspace: AttachedWorkspace
  standing:
    | Readonly<{ state: 'usable'; directory: string }>
    | Readonly<{ state: 'unusable' | 'unread'; reason: string }>
}>

export type SilentMember = Readonly<{ member: string; name: string }>

export type HeldReading = Readonly<{
  mark: string
  name: string
  directories: readonly string[]
  attached: boolean
}>

export type Unwritable =
  | Readonly<{ why: 'untold'; name: string }>
  | Readonly<{ why: 'too-many'; kept: number; most: number }>

export type ResourceSelectionReading =
  | Readonly<{
      kind: 'read'
      selection: SelectedResource | NothingSelected
      directory: HeldWorkingDirectory
      attached?: readonly AttachedNow[]
      silent?: readonly SilentMember[]
      held?: readonly HeldReading[]
      unwritable?: Unwritable
      revision: string
    }>
  | Readonly<{ kind: 'refused'; failure: SessionFailure }>
  | Readonly<{ kind: 'unavailable' }>

export type ResourceSelections = Readonly<{
  read(access: SessionAccess<Principal>): Promise<ResourceSelectionReading>
}>

export type SettingPresence =
  | Readonly<{ kind: 'unset' }>
  | Readonly<{ kind: 'set'; value: unknown }>

export type SessionSetting = Readonly<{
  name: SettingName
  title: string
  purpose: string
  appliesAt: string
  consequence: string | null
  valueSchema: unknown
  own: SettingPresence
  outer: SettingPresence
  effective: Readonly<{ value: SettingPresence; source: 'default' | 'tenant' | 'session' | null }>
  locked: boolean
  opening?: string
  takes(value: unknown): boolean
}>

export type SessionSettings = Readonly<{
  read(
    tenant: TenantId,
    work: Pick<WorkSnapshot, 'changes' | 'definition' | 'relation'>,
  ): Promise<readonly SessionSetting[] | undefined>
}>

export type LoopTargetCheck =
  | Readonly<{ kind: 'selectable'; basis: DurableEvidence }>
  | Readonly<{
      kind: 'refused'
      reason: 'unknown-name' | 'disabled' | 'not-allowed' | 'unfit'
      detail: string | null
    }>
  | Readonly<{ kind: 'unavailable' }>

export type LoopTargets = Readonly<{
  check(
    input: Readonly<{ principal: Principal; tenant: TenantId; name: string; definition: Adoption }>,
  ): Promise<LoopTargetCheck>
}>

export type LoopSelectionReading =
  | Readonly<{
      kind: 'read'
      loop: string | null
      selected: 'none' | 'named' | 'graph'
      revision: string
      definition: Adoption
    }>
  | Readonly<{ kind: 'refused'; failure: SessionFailure }>
  | Readonly<{ kind: 'unavailable' }>

export type LoopSelections = Readonly<{
  read(access: SessionAccess<Principal>): Promise<LoopSelectionReading>
}>

export type OpenedWork = (
  access: SessionAccess<Principal>,
) => Promise<Outcome<WorkSnapshot, SessionFailure>>

export type KeptValue =
  | Readonly<{ kind: 'read'; value: JsonValue }>
  | Readonly<{ kind: 'unavailable' }>

export type KeptValues = Readonly<{
  read(input: Readonly<{ tenant: TenantId; session: string; digest: string }>): Promise<KeptValue>
}>

export type RunFailureFault = Readonly<{
  cause: string
  upstreamStatus: string | null
  throttled: boolean
}>

export type RunFailureCause = Readonly<{
  kind: string
  detail: string | null
  fault: RunFailureFault | null
  interruptions?: number
}>

export type RunFailureReading =
  | Readonly<{ kind: 'cause'; cause: RunFailureCause }>
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'unavailable' }>

export interface RunFailureCauses {
  read(
    input: Readonly<{ principal: Principal; tenant: TenantId; session: SessionId; run: RunId }>,
  ): Promise<RunFailureReading>
}

export type ResolvedDefinition = Readonly<{
  type: 'master' | 'non-master'
  candidate: Adoption
  execution: Adoption
  entryContract: Adoption
  tenantDefaults: Adoption
  initialModelSelection?: SavedModelSelection
}>

export type DefinitionResolver = (
  definition: string,
  tenant: TenantId,
) => ResolvedDefinition | undefined | Promise<ResolvedDefinition | undefined | 'unavailable'>

export type SessionAccessSettings = Readonly<{
  maxPageBytes: number
  historyKinds: readonly string[]
  defaultListLimit: number
  maxListLimit: number
  requestQueueLimit: number
  requestRetryDelaysMs: readonly number[]
}>

/** What a model route resolves to for a session's selection: Model answers it, the release adapts. */
export type ModelTargetCheck =
  | Readonly<{
      kind: 'selectable'
      credential: 'available' | 'missing' | 'unknown'
      reasoningEfforts?: readonly NonNullable<SavedModelSelection['reasoningEffort']>[]
      basis: DurableEvidence
    }>
  | Readonly<{
      kind: 'refused'
      reason: 'unknown-name' | 'withdrawn' | 'excluded' | 'modality' | 'locked' | 'scope'
      blocks?: readonly Readonly<{ message: string; block: string }>[]
    }>
  | Readonly<{ kind: 'unavailable' }>

export interface ModelTargets {
  check(
    input: Readonly<{ principal: Principal; tenant: TenantId; route: string; session?: SessionId }>,
  ): Promise<ModelTargetCheck>
}

/** Whether a tenant may attach an instance, or select a DRB, now: the owner answers, the release adapts. */
export type WorkspaceTargetCheck =
  | Readonly<{
      kind: 'attachable'
      directory: string
      rootIdentity?: string
      copiedFrom?: readonly string[]
      /** The person had its rules hold for all the work, wherever it is done. */
      rules?: 'everywhere'
      attachment: WorkspaceAttachment
      attached: AttachedWorkspace
      basis: DurableEvidence
    }>
  | Readonly<{ kind: 'refused'; reason: 'not-permitted' | 'instance-unavailable' }>
  | Readonly<{ kind: 'unavailable' }>

export interface WorkspaceTargets {
  check(
    input: Readonly<{
      principal: Principal
      tenant: TenantId
      workspace: WorkspaceId
      instance: string
    }>,
  ): Promise<WorkspaceTargetCheck>
}

export type DrbTargetCheck =
  | Readonly<{
      kind: 'selectable'
      selected: SelectedDrb
      attached: readonly AttachedWorkspace[]
      basis: DurableEvidence
      directory: string | null
    }>
  | Readonly<{ kind: 'refused'; reason: 'not-permitted' | 'not-in-use' }>
  | Readonly<{ kind: 'unavailable' }>

export interface DrbTargets {
  check(
    input: Readonly<{ principal: Principal; tenant: TenantId; drb: string }>,
  ): Promise<DrbTargetCheck>
}
