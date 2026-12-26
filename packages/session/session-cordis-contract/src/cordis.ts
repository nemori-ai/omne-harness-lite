import { type Context, Service } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  DerivedAdmission,
  DerivedInputKind,
  SessionDerivedInputs,
  WorkLines,
} from '@omne-harness/session-contract'
import type {
  AgentDrivePort,
  SessionAdoptionSource,
  SessionDelegatedTransactions,
  SessionPrincipalBindingSource,
  SessionScopeOwnerSource,
  SessionContinuitySource,
  SessionWorkPrincipals,
  DurableEvidence,
  ScopeReleasePort,
  SessionAccessCheck,
  SessionCallControl,
  SessionCallStates,
  SessionCallerClass,
  SessionClock,
  SessionContextInput,
  SessionDirectory,
  SessionEvidenceBridge,
  SessionFaces,
  SessionId,
  SessionIdentityBridge,
  SessionIdleInput,
  SessionInternalPrincipals,
  SessionNotifier,
  SessionRevision,
  SessionTransactionPort,
} from '@omne-harness/session-contract'
import type { SessionAdoptedRequests, SessionRequestContents } from './adopted-request.ts'
import type { SessionExecutionLog } from './execution-log.ts'
import type { SessionCursorSigning } from './cursor-signing.ts'
import type { SessionReplayFacts, SessionScopeLookup } from './context-facts.ts'
import type { SessionContextBlocksService } from './context-blocks.ts'
import type {
  SessionBeforeIntakeService,
  SessionInputSourcesService,
  SessionUtteranceResolverService,
} from './points.ts'
import type { SessionMentionSourcesService } from './mention-sources.ts'

export * from './history-search.ts'

export type SessionIntercept = Readonly<{ caller: SessionCallerClass }>

/** @owner packages/session/session-contract */
export abstract class SessionService<P = unknown> extends Service<SessionIntercept> {
  static readonly provide = 'session'
  constructor(ctx: Context) {
    super(ctx, SessionService.provide)
  }
  abstract readonly work: SessionFaces<P>['work']
  abstract readonly management: SessionFaces<P>['management']
  abstract readonly reconciliation: SessionFaces<P>['reconciliation']
  abstract readonly history: SessionFaces<P>['history']
  get directory(): SessionDirectory<P> | undefined {
    return undefined
  }
}
export const sessionKey = SessionService.provide

/** @owner packages/session/session-contract */
export abstract class SessionAccessCheckService<P = unknown>
  extends Service
  implements SessionAccessCheck<P>
{
  static readonly provide = 'sessionAccessCheck'
  constructor(ctx: Context) {
    super(ctx, SessionAccessCheckService.provide)
  }
  abstract readonly check: SessionAccessCheck<P>['check']
}
export const sessionAccessCheckKey = SessionAccessCheckService.provide

/** @owner packages/session/session-contract */
export abstract class SessionTransactionPortService<P = unknown>
  extends Service
  implements SessionTransactionPort<P>
{
  static readonly provide = 'sessionTransactions'
  constructor(ctx: Context) {
    super(ctx, SessionTransactionPortService.provide)
  }
  abstract readonly commit: SessionTransactionPort<P>['commit']
  abstract readonly readWork: SessionTransactionPort<P>['readWork']
  abstract readonly readCurrentScope: SessionTransactionPort<P>['readCurrentScope']
  abstract readonly readCall: SessionTransactionPort<P>['readCall']
  abstract readonly readInput: SessionTransactionPort<P>['readInput']
  abstract readonly queryOperation: SessionTransactionPort<P>['queryOperation']
  abstract readonly queryControlOperation: SessionTransactionPort<P>['queryControlOperation']
  abstract readonly readModelSelection: SessionTransactionPort<P>['readModelSelection']
  abstract readonly commitEntries: SessionTransactionPort<P>['commitEntries']
  declare readonly commitLog?: NonNullable<SessionTransactionPort<P>['commitLog']>
  abstract readonly history: SessionTransactionPort<P>['history']
  abstract readonly pending: SessionTransactionPort<P>['pending']
  declare readonly directory?: NonNullable<SessionTransactionPort<P>['directory']>
  abstract readonly references: SessionTransactionPort<P>['references']
  abstract readonly releasedScopes: SessionTransactionPort<P>['releasedScopes']
}
export const sessionTransactionsKey = SessionTransactionPortService.provide

/** @owner packages/session/session-contract */
export abstract class SessionInternalPrincipalsService<P = unknown>
  extends Service
  implements SessionInternalPrincipals<P>
{
  static readonly provide = 'sessionPrincipals'
  constructor(ctx: Context) {
    super(ctx, SessionInternalPrincipalsService.provide)
  }
  abstract readonly coordinator: SessionInternalPrincipals<P>['coordinator']
  abstract readonly maintainer: SessionInternalPrincipals<P>['maintainer']
}
export const sessionPrincipalsKey = SessionInternalPrincipalsService.provide

/**
 * The delegated entry from the Session execution boundary to storage. Trusted: the assembly makes
 * it visible to the `session-provider` row only, never on the shared root.
 *
 * @owner packages/session/session-contract
 */
export abstract class SessionDelegatedTransactionsService<P = unknown>
  extends Service
  implements SessionDelegatedTransactions<P>
{
  static readonly provide = 'sessionDelegatedTransactions'
  constructor(ctx: Context) {
    super(ctx, SessionDelegatedTransactionsService.provide)
  }
  abstract readonly bind: SessionDelegatedTransactions<P>['bind']
}
export const sessionDelegatedTransactionsKey = SessionDelegatedTransactionsService.provide

/**
 * The per-session principals of the coordinators and maintainers. Trusted: the assembly entry
 * provides it, visible to the `session-provider` row only.
 *
 * @owner packages/session/session-contract
 */
export abstract class SessionWorkPrincipalsService<P = unknown>
  extends Service
  implements SessionWorkPrincipals<P>
{
  static readonly provide = 'sessionWorkPrincipals'
  constructor(ctx: Context) {
    super(ctx, SessionWorkPrincipalsService.provide)
  }
  abstract readonly forSession: SessionWorkPrincipals<P>['forSession']
}
export const sessionWorkPrincipalsKey = SessionWorkPrincipalsService.provide

/**
 * Whether a session continues another by continuity handoffs (`sessionContinuity/1`), lent to
 * external rows: a row that judges by session asks it when its caller is not the session it knows.
 * Three answers and nothing else. The `session-provider` row provides it.
 *
 * @owner packages/session/session-contract
 */
export abstract class SessionContinuityService extends Service implements SessionContinuitySource {
  static readonly provide = 'sessionContinuity'
  constructor(ctx: Context) {
    super(ctx, SessionContinuityService.provide)
  }
  abstract readonly read: SessionContinuitySource['read']
}
export const sessionContinuityKey = SessionContinuityService.provide

/**
 * The work of a session, whichever session goes on with it: what a domain keeps for that work, asks
 * of it, sends to it or stops goes through here. The `session-provider` row provides it.
 *
 * @owner packages/session/session-contract
 */
export abstract class WorkLinesService extends Service implements WorkLines<unknown> {
  static readonly provide = 'workLines'
  constructor(ctx: Context) {
    super(ctx, WorkLinesService.provide)
  }
  abstract readonly lineOf: WorkLines<unknown>['lineOf']
  abstract readonly standing: WorkLines<unknown>['standing']
  abstract readonly send: WorkLines<unknown>['send']
  abstract readonly fate: WorkLines<unknown>['fate']
  abstract readonly stop: WorkLines<unknown>['stop']
  abstract readonly voiceOf: WorkLines<unknown>['voiceOf']
}
export const workLinesKey = WorkLinesService.provide

/**
 * The tenant ownership read of established sessions. Trusted: the `session-storage` row provides
 * it, and only the assembly entry reads it, per call.
 *
 * @owner packages/session/session-contract
 */
export abstract class SessionPrincipalBindingsService
  extends Service
  implements SessionPrincipalBindingSource
{
  static readonly provide = 'sessionPrincipalBindings'
  constructor(ctx: Context) {
    super(ctx, SessionPrincipalBindingsService.provide)
  }
  abstract readonly read: SessionPrincipalBindingSource['read']
}
export const sessionPrincipalBindingsKey = SessionPrincipalBindingsService.provide

/**
 * The durable owner of a Context scope: the session that minted it, read from the record Session
 * writes in the minting commit. Trusted: the `session-storage` row provides it, and only the
 * assembly entry reads it, per call, where the holder's in-process index has not seen the scope.
 *
 * @owner packages/session/session-contract
 */
export abstract class SessionScopeOwnersService extends Service implements SessionScopeOwnerSource {
  static readonly provide = 'sessionScopeOwners'
  constructor(ctx: Context) {
    super(ctx, SessionScopeOwnersService.provide)
  }
  abstract readonly lookup: SessionScopeOwnerSource['lookup']
}
export const sessionScopeOwnersKey = SessionScopeOwnersService.provide

/** @owner packages/session/session-contract */
export abstract class SessionIdentityBridgeService<P = unknown>
  extends Service
  implements SessionIdentityBridge<P>
{
  static readonly provide = 'sessionIdentity'
  constructor(ctx: Context) {
    super(ctx, SessionIdentityBridgeService.provide)
  }
  abstract readonly prepare: SessionIdentityBridge<P>['prepare']
}
export const sessionIdentityKey = SessionIdentityBridgeService.provide

/** @owner packages/session/session-contract */
export abstract class SessionEvidenceBridgeService<P = unknown>
  extends Service
  implements SessionEvidenceBridge<P>
{
  static readonly provide = 'sessionEvidence'
  constructor(ctx: Context) {
    super(ctx, SessionEvidenceBridgeService.provide)
  }
  abstract readonly prepare: SessionEvidenceBridge<P>['prepare']
}
export const sessionEvidenceKey = SessionEvidenceBridgeService.provide

/** @owner packages/session/session-contract */
export abstract class SessionClockService extends Service implements SessionClock {
  static readonly provide = 'sessionClock'
  constructor(ctx: Context) {
    super(ctx, SessionClockService.provide)
  }
  abstract readonly sample: SessionClock['sample']
  abstract readonly waitUntil: SessionClock['waitUntil']
}
export const sessionClockKey = SessionClockService.provide

/** @owner packages/session/session-contract */
export abstract class SessionIdleInputService<P = unknown>
  extends Service
  implements SessionIdleInput<P>
{
  static readonly provide = 'sessionIdleInput'
  constructor(ctx: Context) {
    super(ctx, SessionIdleInputService.provide)
  }
  abstract readonly inspect: SessionIdleInput<P>['inspect']
  abstract readonly prepare: SessionIdleInput<P>['prepare']
}
export const sessionIdleInputKey = SessionIdleInputService.provide

/** @owner packages/session/session-contract */
export abstract class SessionContextInputService<P = unknown>
  extends Service
  implements SessionContextInput<P>
{
  static readonly provide = 'sessionContextInput'
  constructor(ctx: Context) {
    super(ctx, SessionContextInputService.provide)
  }
  abstract readonly prepare: SessionContextInput<P>['prepare']
}
export const sessionContextInputKey = SessionContextInputService.provide

/** @owner packages/session/session-contract */
export abstract class SessionNotifierService extends Service implements SessionNotifier {
  static readonly provide = 'sessionNotifier'
  constructor(ctx: Context) {
    super(ctx, SessionNotifierService.provide)
  }
  abstract readonly committed: SessionNotifier['committed']
}
export const sessionNotifierKey = SessionNotifierService.provide

/** @owner packages/session/session-contract */
export abstract class AgentDrivePortService extends Service implements AgentDrivePort {
  static readonly provide = 'sessionAgentDrive'
  constructor(ctx: Context) {
    super(ctx, AgentDrivePortService.provide)
  }
  abstract readonly invoke: AgentDrivePort['invoke']
  abstract readonly submit: AgentDrivePort['submit']
  abstract readonly resume: AgentDrivePort['resume']
  abstract readonly control: AgentDrivePort['control']
  abstract readonly detach: AgentDrivePort['detach']
  abstract readonly handOver: AgentDrivePort['handOver']
  abstract readonly recordResult: AgentDrivePort['recordResult']
  abstract readonly close: AgentDrivePort['close']
  abstract readonly query: AgentDrivePort['query']
  abstract readonly inspect: AgentDrivePort['inspect']
  abstract readonly prewarm: AgentDrivePort['prewarm']
}
export const sessionAgentDriveKey = AgentDrivePortService.provide

/** @owner packages/session/session-contract */
export abstract class ScopeReleasePortService extends Service implements ScopeReleasePort {
  static readonly provide = 'sessionScopeRelease'
  constructor(ctx: Context) {
    super(ctx, ScopeReleasePortService.provide)
  }
  abstract readonly release: ScopeReleasePort['release']
}
export const sessionScopeReleaseKey = ScopeReleasePortService.provide

/** @owner packages/session/session-contract */
export abstract class SessionCallControlService extends Service implements SessionCallControl {
  static readonly provide = 'sessionCallControl'
  constructor(ctx: Context) {
    super(ctx, SessionCallControlService.provide)
  }
  abstract readonly control: SessionCallControl['control']
}
export const sessionCallControlKey = SessionCallControlService.provide

/** @owner packages/session/session-contract */
export abstract class SessionCallStatesService extends Service implements SessionCallStates {
  static readonly provide = 'sessionCallStates'
  constructor(ctx: Context) {
    super(ctx, SessionCallStatesService.provide)
  }
  abstract readonly read: SessionCallStates['read']
}
export const sessionCallStatesKey = SessionCallStatesService.provide

export type SessionTenantSource = Readonly<{
  enumerate(): Promise<
    | Readonly<{ ok: readonly TenantId[] }>
    | Readonly<{ failure: Readonly<{ kind: 'unavailable' | 'denied'; diagnostic: string }> }>
  >
}>

/** @owner packages/session/session-cordis-contract */
export abstract class SessionTenantSourceService extends Service implements SessionTenantSource {
  static readonly provide = 'sessionTenants'
  constructor(ctx: Context) {
    super(ctx, SessionTenantSourceService.provide)
  }
  abstract readonly enumerate: SessionTenantSource['enumerate']
}
export const sessionTenantsKey = SessionTenantSourceService.provide

/** @owner packages/session/session-contract */
export abstract class SessionAdoptionSourceService<P = unknown>
  extends Service
  implements SessionAdoptionSource<P>
{
  static readonly provide = 'sessionAdoptionSource'
  constructor(ctx: Context) {
    super(ctx, SessionAdoptionSourceService.provide)
  }
  abstract readonly prepare: SessionAdoptionSource<P>['prepare']
  declare readonly plan?: NonNullable<SessionAdoptionSource<P>['plan']>
}
export const sessionAdoptionSourceKey = SessionAdoptionSourceService.provide

/**
 * The replay facts of the context holder: what its durable facts say about the checkpointed
 * blocks of a scope. Trusted: the `session-ad03` row provides it, and only the assembly entry of
 * Runtime Context reads it, per call. A missing service reads as `unavailable`.
 *
 * @owner packages/session/session-cordis-contract
 */
export abstract class SessionReplayFactsService extends Service implements SessionReplayFacts {
  static readonly provide = 'sessionReplayFacts'
  constructor(ctx: Context) {
    super(ctx, SessionReplayFactsService.provide)
  }
  abstract readonly stepCommittedBlocks: SessionReplayFacts['stepCommittedBlocks']
}
export const sessionReplayFactsKey = SessionReplayFactsService.provide

/**
 * The session that a scope belongs to. Trusted: the `session-ad03` row provides it from the index
 * that the holder keeps, and only the assembly entry of Runtime Context reads it, per call. A
 * missing service reads as `unavailable`, never as a grant.
 *
 * @owner packages/session/session-cordis-contract
 */
export abstract class SessionScopeLookupService extends Service implements SessionScopeLookup {
  static readonly provide = 'sessionScopeLookup'
  constructor(ctx: Context) {
    super(ctx, SessionScopeLookupService.provide)
  }
  abstract readonly lookup: SessionScopeLookup['lookup']
}
export const sessionScopeLookupKey = SessionScopeLookupService.provide

/**
 * The narrow cursor signing of the Session reads. A provider signs and verifies with its current
 * key per call. The consumer takes it per call (`ctx.get`) and treats absence as `unavailable`.
 *
 * @owner packages/session/session-cordis-contract
 */
export abstract class SessionCursorSigningService extends Service implements SessionCursorSigning {
  static readonly provide = 'sessionCursorSigning'
  constructor(ctx: Context) {
    super(ctx, SessionCursorSigningService.provide)
  }
  abstract readonly sign: SessionCursorSigning['sign']
  abstract readonly verify: SessionCursorSigning['verify']
}
export const sessionCursorSigningKey = SessionCursorSigningService.provide

/**
 * The adopted request of a session, saved with an M0 (FIXED-FACTS F4): of the call a reference
 * names, or else of the last main-purpose M0. The `agent-journal` row provides it in the plugin
 * body of `agentJournal`, so it is in the same authoritative ordering as the Agent records. The
 * consumer takes it per call (`ctx.get`) and treats absence as `unavailable`.
 *
 * @owner packages/session/session-cordis-contract
 */
export abstract class SessionAdoptedRequestsService<P = unknown>
  extends Service
  implements SessionAdoptedRequests<P>
{
  static readonly provide = 'sessionAdoptedRequests'
  constructor(ctx: Context) {
    super(ctx, SessionAdoptedRequestsService.provide)
  }
  abstract readonly readAdoptedRequest: SessionAdoptedRequests<P>['readAdoptedRequest']
  abstract readonly readRequestChoices: SessionAdoptedRequests<P>['readRequestChoices']
}
export const sessionAdoptedRequestsKey = SessionAdoptedRequestsService.provide

/**
 * The texts the fixed request records of a tenant name by digest. The `agent-journal` row provides it
 * beside the adopted requests; the consumer takes it per call and treats absence as `unavailable`.
 *
 * @owner packages/session/session-cordis-contract
 */
export abstract class SessionRequestContentsService<P = unknown>
  extends Service
  implements SessionRequestContents<P>
{
  static readonly provide = 'sessionRequestContents'
  constructor(ctx: Context) {
    super(ctx, SessionRequestContentsService.provide)
  }
  abstract readonly keep: SessionRequestContents<P>['keep']
  abstract readonly read: SessionRequestContents<P>['read']
}
export const sessionRequestContentsKey = SessionRequestContentsService.provide

/** @owner packages/session/session-cordis-contract */
export abstract class SessionExecutionLogService extends Service implements SessionExecutionLog {
  static readonly provide = 'sessionExecutionLog'
  constructor(ctx: Context) {
    super(ctx, SessionExecutionLogService.provide)
  }
  abstract readonly openTenant: SessionExecutionLog['openTenant']
  abstract readonly unsettled: SessionExecutionLog['unsettled']
}
export const sessionExecutionLogKey = SessionExecutionLogService.provide

export * from './points.ts'
export * from './mention-sources.ts'
export { onceAnOpening, type OnceAnOpening } from './opening-reads.ts'
export type { FoundGiven, MentionFinding, ThingGiven } from './mention-finding.ts'
export * from './context-blocks.ts'
export * from './listed-work.ts'

/**
 * The admissions of the inputs Session derives from a fact of its own log. The adapter that
 * registers the sources of a kind provides it; the single writer takes it at each commit, and an
 * absent service or a null answer leaves the derived input `unavailable`.
 *
 * @owner packages/session/session-contract
 */
export abstract class SessionDerivedInputsService extends Service implements SessionDerivedInputs {
  static readonly provide = 'sessionDerivedInputs'
  constructor(ctx: Context) {
    super(ctx, SessionDerivedInputsService.provide)
  }
  abstract admission(kind: DerivedInputKind): DerivedAdmission | null
}
export const sessionDerivedInputsKey = SessionDerivedInputsService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    session: SessionService<unknown>
    sessionInputSources: SessionInputSourcesService
    sessionBeforeIntake: SessionBeforeIntakeService
    sessionContextBlocks: SessionContextBlocksService
    sessionUtteranceResolver: SessionUtteranceResolverService
    sessionMentionSources: SessionMentionSourcesService
    sessionDerivedInputs: SessionDerivedInputsService
    sessionAccessCheck: SessionAccessCheckService<unknown>
    sessionTransactions: SessionTransactionPortService<unknown>
    sessionPrincipals: SessionInternalPrincipalsService<unknown>
    sessionDelegatedTransactions: SessionDelegatedTransactionsService<unknown>
    sessionWorkPrincipals: SessionWorkPrincipalsService<unknown>
    sessionContinuity: SessionContinuityService
    workLines: WorkLinesService
    sessionPrincipalBindings: SessionPrincipalBindingsService
    sessionScopeOwners: SessionScopeOwnersService
    sessionIdentity: SessionIdentityBridgeService<unknown>
    sessionEvidence: SessionEvidenceBridgeService<unknown>
    sessionClock: SessionClockService
    sessionIdleInput: SessionIdleInputService<unknown>
    sessionContextInput: SessionContextInputService<unknown>
    sessionNotifier: SessionNotifierService
    sessionAgentDrive: AgentDrivePortService
    sessionScopeRelease: ScopeReleasePortService
    sessionCallControl: SessionCallControlService
    sessionCallStates: SessionCallStatesService
    sessionTenants: SessionTenantSourceService
    sessionAdoptionSource: SessionAdoptionSourceService<unknown>
    sessionCursorSigning: SessionCursorSigningService
    sessionReplayFacts: SessionReplayFactsService
    sessionScopeLookup: SessionScopeLookupService
    sessionAdoptedRequests: SessionAdoptedRequestsService<unknown>
    sessionRequestContents: SessionRequestContentsService<unknown>
    sessionExecutionLog: SessionExecutionLogService
  }
  interface Events {
    /**
     * A committed batch of one session. The payload has identities, the revision, the evidence of
     * the original commit and the entry kinds of the batch. It has no message text, credentials
     * or attachment addresses. It is a wake-up only, not a source of fact.
     *
     * Where it is dispatched: the session log has one writer, and the one landing of its commits
     * (session-storage-sql「本批与提交通知」) tells each fresh batch, once, to the notifiers
     * registered on the database. The notifier that session-cordis makes
     * (`createSessionCommitNotifier`) dispatches this event. A recall, a rollback and a commit that
     * wrote no entry dispatch nothing. The dispatch comes after the commit, outside its
     * transaction, does not wait for listeners, and keeps the commit result when a listener fails.
     * The session provider only listens. A missed notification is recovered by the authoritative
     * scan.
     *
     * @mode parallel
     * @param tenant - the tenant that owns the session.
     * @param session - the session that changed.
     * @param revision - the revision of the batch, as the writer gave it; a retry keeps the same
     *   value.
     * @param source - the evidence of the batch receipt; a retry keeps the same value.
     * @param kinds - the entry kinds that the batch wrote, without repeats.
     */
    'session-cordis-contract/committed'(
      tenant: TenantId,
      session: SessionId,
      revision: SessionRevision,
      source: DurableEvidence,
      kinds: readonly string[],
    ): void
    /**
     * This process lets go of what it keeps for one session at rest: every holder drops its share,
     * and builds it again from the log when the session is worked on again, as after a restart. It
     * says nothing of the session itself, which is as open as before. Work under way keeps a
     * session from being let go; a holder that still finds some of its own under way keeps it.
     *
     * @mode parallel
     * @param tenant - the tenant that owns the session.
     * @param session - the session at rest.
     */
    'session-cordis-contract/let-go'(tenant: TenantId, session: SessionId): void
  }
}
