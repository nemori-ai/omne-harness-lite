import type {
  CallContext,
  Dispatch,
  GateRef,
  GraphFact,
  Instant,
  LoopGraph,
  ModelSelection,
  NamedLoop,
  PermittedCall,
  ReasoningEffort,
  ReportShape,
  ReportsAnswer,
  SessionRef,
  StepModels,
  TenantId,
} from '@omne-harness/dispatch-contract'

export type AuthorityAction = 'dispatch' | 'withdraw' | 'report' | 'message' | 'read'
export type AuthorityAnswer = 'permitted' | 'denied' | 'unavailable'

export interface DispatchAuthority {
  /** Whether this subject may do this now. Asked on every operation, never cached. */
  decide(ctx: CallContext, action: AuthorityAction): Promise<AuthorityAnswer>
}

/** Asks the authority; a failure to answer is `unavailable`, never an allowance. */
export async function ask(
  authority: DispatchAuthority,
  ctx: CallContext,
  action: AuthorityAction,
): Promise<AuthorityAnswer> {
  try {
    return await authority.decide(ctx, action)
  } catch {
    return 'unavailable'
  }
}

/** A read either returns the fact or says it could not read. It never answers empty instead. */
export type PortRead<T> = Readonly<{ kind: 'read'; value: T }> | Readonly<{ kind: 'unavailable' }>

export type ContextMoment =
  | Readonly<{ kind: 'moment'; moment: string }>
  | Readonly<{ kind: 'none' }>

export interface ContextCopies {
  /** Fixes the moment of the dispatcher's conversation its session of a spawn is forked at: before the asking message, or its end now when no model step asks. A text only stored and handed on. */
  moment(
    tenant: TenantId,
    dispatcher: SessionRef,
    asking: string | null,
  ): Promise<PortRead<ContextMoment>>
}

export type LoopFitAnswer =
  | Readonly<{ kind: 'fits'; basis: NamedLoop['basis'] }>
  | Readonly<{ kind: 'unfit'; detail: string }>

export type WorkflowHeld = Readonly<{
  version: string
  graph: LoopGraph
  input: ReportShape | null
  outcome: ReportShape | null
}>

export type StepModelProblems = Readonly<{ problems: readonly string[] }>

export interface AgentDefinitions {
  /** The type of the definition of this name as the dispatching session sees it now, or null when it sees none. */
  typeOf(
    tenant: TenantId,
    name: string,
    dispatcher: SessionRef,
  ): Promise<PortRead<'master' | 'non-master' | null>>
  loopFit(
    tenant: TenantId,
    asked: Readonly<{ loop: string; agent: string }>,
    dispatcher: SessionRef,
  ): Promise<PortRead<LoopFitAnswer>>
  graphFit(
    tenant: TenantId,
    asked: Readonly<{ graph: LoopGraph; agent: string }>,
    dispatcher: SessionRef,
  ): Promise<PortRead<GraphFact>>
  workflowOf(
    tenant: TenantId,
    name: string,
    models: StepModels,
  ): Promise<PortRead<WorkflowHeld | StepModelProblems | null>>
}

export type ModelAsked = Readonly<{
  route: string | null
  effort: ReasoningEffort | null
  agent: string
  forked: boolean
}>

export type ModelFitAnswer =
  | Readonly<{ kind: 'fits'; name: string; basis: ModelSelection['basis'] }>
  | Readonly<{ kind: 'unfit'; detail: string }>

export interface ModelChoices {
  check(ctx: CallContext, asked: ModelAsked): Promise<PortRead<ModelFitAnswer>>
}

/** `reviews`: another looks at each before a person is asked, and what it says holds for that one alone. */
export type OwnStanding = Readonly<{
  gate: GateRef | null
  stands: 'allowed' | 'reviews' | 'asks' | 'denied'
}>

export interface OwnPermissions {
  standing(ctx: CallContext, call: PermittedCall): Promise<PortRead<OwnStanding>>
}

export interface DispatchReports {
  told(dispatch: Dispatch): Promise<ReportsAnswer>
}

export interface Clock {
  now(): Instant
}

/** A wake-up. It may come early, late, twice or never: the registry holds what is to be done. */
export interface ReconcileHints {
  wake(tenant: TenantId): void
}
