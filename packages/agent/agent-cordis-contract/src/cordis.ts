import { entryTables, nothing } from './entry-tables.ts'
import { heldPoint } from '@omne-harness/assets'
import { randomBytes } from 'node:crypto'
import { type Context, CordisError, Service } from '@deepseek-ai/cordis'
import {
  decodeAgentInstanceId,
  decodeAgentOperationId,
  decodeAgentRegistrationId,
  judgeEvidence,
  type ActionAdmission,
  type AgentAccessCheck,
  type AgentAccessOperation,
  type AgentAdoptions,
  type AgentClock,
  type CacheWarmth,
  type AgentDirectory,
  type AgentExecutionControl,
  type AgentExecutionRecovery,
  type AgentInstanceHost,
  type AgentInstanceId,
  type AgentJournal,
  type AgentJournalEntries,
  type AgentMaterials,
  type AgentReceivedCommits,
  type AgentReceivedRecords,
  type AgentRegistrationId,
  type CurrentConditions,
  type RunCancels,
  type CompactionInputStore,
  type ContextCompaction,
  type DecisionCards,
  type ExtensionImplementations,
  type Failure,
  type MessageHandoff,
  type ModelReceptionTargets,
  type ToolReceptionTargets,
  type AgentLoopJournal,
  type LoopDefinitions,
  type LoopGraphs,
  type LoopSelection,
  type ModelSelection,
  type NestedActionAdmission,
  type RegisteredReads,
  type Registration,
  type RegistrationState,
  type RequestPreparation,
  type Reply,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  AgentInstanceProvision,
  AgentLocalRoute,
  AgentRegistrationInput,
  AgentWithdrawalInput,
} from './index.ts'

export type { AgentLocalRoute, AgentRegistrationInput, AgentWithdrawalInput } from './index.ts'

export interface AgentPublicationAuthority<P> {
  check(
    input: AgentRegistrationInput<P> | AgentWithdrawalInput<P>,
    caller: Context,
  ): Outcome<void, Failure>
}

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentJournalService<P> extends Service implements AgentJournal<P> {
  static readonly provide = 'agentJournal'
  constructor(ctx: Context) {
    super(ctx, AgentJournalService.provide)
  }
  abstract readonly attach: AgentJournal<P>['attach']
  abstract readonly detach: AgentJournal<P>['detach']
  abstract readonly submit: AgentJournal<P>['submit']
  abstract readonly control: AgentJournal<P>['control']
  abstract readonly acknowledge: AgentJournal<P>['acknowledge']
  abstract readonly abandon: AgentJournal<P>['abandon']
  abstract readonly recordResult: AgentJournal<P>['recordResult']
  abstract readonly recordControl: AgentJournal<P>['recordControl']
  abstract readonly inputs: AgentJournal<P>['inputs']
  abstract readonly reach: AgentJournal<P>['reach']
  abstract readonly query: AgentJournal<P>['query']
  abstract readonly inputAcceptance: AgentJournal<P>['inputAcceptance']
  abstract readonly output: AgentJournal<P>['output']
  abstract readonly capabilities: AgentJournal<P>['capabilities']
}
export const agentJournalKey = AgentJournalService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class LoopJournalService<P> extends Service implements AgentLoopJournal<P> {
  static readonly provide = 'agentLoopJournal'
  constructor(ctx: Context) {
    super(ctx, LoopJournalService.provide)
  }
  abstract readonly openLoop: AgentLoopJournal<P>['openLoop']
  abstract readonly appendLoop: AgentLoopJournal<P>['appendLoop']
  abstract readonly loadLoop: AgentLoopJournal<P>['loadLoop']
}
export const agentLoopJournalKey = LoopJournalService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentAccessCheckService<P> extends Service implements AgentAccessCheck<P> {
  static readonly provide = 'agentAccessCheck'
  constructor(ctx: Context) {
    super(ctx, AgentAccessCheckService.provide)
  }
  abstract readonly check: AgentAccessCheck<P>['check']
}
export const agentAccessCheckKey = AgentAccessCheckService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class ModelSelectionService<P> extends Service implements ModelSelection<P> {
  static readonly provide = 'agentModelSelection'
  constructor(ctx: Context) {
    super(ctx, ModelSelectionService.provide)
  }
  abstract readonly select: ModelSelection<P>['select']
}
export const agentModelSelectionKey = ModelSelectionService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class LoopSelectionService<P> extends Service implements LoopSelection<P> {
  static readonly provide = 'agentLoopSelection'
  constructor(ctx: Context) {
    super(ctx, LoopSelectionService.provide)
  }
  abstract readonly read: LoopSelection<P>['read']
}
export const agentLoopSelectionKey = LoopSelectionService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class LoopDefinitionsService<P> extends Service implements LoopDefinitions<P> {
  static readonly provide = 'agentLoopDefinitions'
  constructor(ctx: Context) {
    super(ctx, LoopDefinitionsService.provide)
  }
  abstract readonly resolve: LoopDefinitions<P>['resolve']
  abstract readonly facts: LoopDefinitions<P>['facts']
}
export const agentLoopDefinitionsKey = LoopDefinitionsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class LoopGraphsService<P> extends Service implements LoopGraphs<P> {
  static readonly provide = 'agentLoopGraphs'
  constructor(ctx: Context) {
    super(ctx, LoopGraphsService.provide)
  }
  abstract readonly read: LoopGraphs<P>['read']
}
export const agentLoopGraphsKey = LoopGraphsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class ActionAdmissionService<P> extends Service implements ActionAdmission<P> {
  static readonly provide = 'agentActionAdmission'
  constructor(ctx: Context) {
    super(ctx, ActionAdmissionService.provide)
  }
  abstract readonly admit: ActionAdmission<P>['admit']
}
export const agentActionAdmissionKey = ActionAdmissionService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class DecisionCardsService<P> extends Service implements DecisionCards<P> {
  static readonly provide = 'agentDecisionCards'
  constructor(ctx: Context) {
    super(ctx, DecisionCardsService.provide)
  }
  abstract readonly present: DecisionCards<P>['present']
  abstract readonly lookup: DecisionCards<P>['lookup']
  abstract readonly read: DecisionCards<P>['read']
  abstract readonly invalidate: DecisionCards<P>['invalidate']
  abstract readonly changes: DecisionCards<P>['changes']
}
export const agentDecisionCardsKey = DecisionCardsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class MessageHandoffService<P> extends Service implements MessageHandoff<P> {
  static readonly provide = 'agentMessageHandoff'
  constructor(ctx: Context) {
    super(ctx, MessageHandoffService.provide)
  }
  abstract readonly prepare: MessageHandoff<P>['prepare']
  abstract readonly lookup: MessageHandoff<P>['lookup']
  abstract readonly exclude: MessageHandoff<P>['exclude']
}
export const agentMessageHandoffKey = MessageHandoffService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class ExtensionImplementationsService<P>
  extends Service
  implements ExtensionImplementations<P>
{
  static readonly provide = 'agentExtensions'
  constructor(ctx: Context) {
    super(ctx, ExtensionImplementationsService.provide)
  }
  abstract readonly resolve: ExtensionImplementations<P>['resolve']
}
export const agentExtensionsKey = ExtensionImplementationsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentAdoptionsService<P> extends Service implements AgentAdoptions<P> {
  static readonly provide = 'agentAdoptions'
  constructor(ctx: Context) {
    super(ctx, AgentAdoptionsService.provide)
  }
  abstract readonly resolve: AgentAdoptions<P>['resolve']
  /** None, unless the provider knows what its definitions name. */
  readonly named: NonNullable<AgentAdoptions<P>['named']> = async () => succeed([])
}
export const agentAdoptionsKey = AgentAdoptionsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class CurrentConditionsService<P> extends Service implements CurrentConditions<P> {
  static readonly provide = 'agentConditions'
  constructor(ctx: Context) {
    super(ctx, CurrentConditionsService.provide)
  }
  abstract readonly read: CurrentConditions<P>['read']
}
export const agentConditionsKey = CurrentConditionsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class RunCancelsService<P> extends Service implements RunCancels<P> {
  static readonly provide = 'agentRunCancels'
  constructor(ctx: Context) {
    super(ctx, RunCancelsService.provide)
  }
  abstract readonly request: RunCancels<P>['request']
}
export const agentRunCancelsKey = RunCancelsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class RequestPreparationService<P>
  extends Service
  implements RequestPreparation<P>
{
  static readonly provide = 'agentRequests'
  constructor(ctx: Context) {
    super(ctx, RequestPreparationService.provide)
  }
  abstract readonly prepare: RequestPreparation<P>['prepare']
  abstract readonly assessCompaction: RequestPreparation<P>['assessCompaction']
  abstract readonly resume: RequestPreparation<P>['resume']
  abstract readonly prepareOpening: RequestPreparation<P>['prepareOpening']
}
export const agentRequestsKey = RequestPreparationService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class ContextCompactionService<P> extends Service implements ContextCompaction<P> {
  static readonly provide = 'agentCompaction'
  constructor(ctx: Context) {
    super(ctx, ContextCompactionService.provide)
  }
  abstract readonly settled: ContextCompaction<P>['settled']
  abstract readonly admit: ContextCompaction<P>['admit']
  abstract readonly inspect: ContextCompaction<P>['inspect']
  abstract readonly cancel: ContextCompaction<P>['cancel']
  abstract readonly acknowledge: ContextCompaction<P>['acknowledge']
}
export const agentCompactionKey = ContextCompactionService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class CompactionInputStoreService<P>
  extends Service
  implements CompactionInputStore<P>
{
  static readonly provide = 'agentCompactionInputs'
  constructor(ctx: Context) {
    super(ctx, CompactionInputStoreService.provide)
  }
  abstract readonly read: CompactionInputStore<P>['read']
  abstract readonly freeze: CompactionInputStore<P>['freeze']
}
export const agentCompactionInputsKey = CompactionInputStoreService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentMaterialsService<P, B extends ContentBlock>
  extends Service
  implements AgentMaterials<P, B>
{
  static readonly provide = 'agentMaterials'
  constructor(ctx: Context) {
    super(ctx, AgentMaterialsService.provide)
  }
  abstract readonly preserve: AgentMaterials<P, B>['preserve']
  abstract readonly read: AgentMaterials<P, B>['read']
  abstract readonly describe: AgentMaterials<P, B>['describe']
}
export const agentMaterialsKey = AgentMaterialsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class RegisteredReadsService<P> extends Service implements RegisteredReads<P> {
  static readonly provide = 'agentReads'
  constructor(ctx: Context) {
    super(ctx, RegisteredReadsService.provide)
  }
  abstract readonly read: RegisteredReads<P>['read']
  abstract readonly lookup: RegisteredReads<P>['lookup']
}
export const agentReadsKey = RegisteredReadsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class CacheWarmthService<P> extends Service implements CacheWarmth<P> {
  static readonly provide = 'agentCacheWarmth'
  constructor(ctx: Context) {
    super(ctx, CacheWarmthService.provide)
  }
  abstract readonly wish: CacheWarmth<P>['wish']
}
export const agentCacheWarmthKey = CacheWarmthService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentClockService extends Service implements AgentClock {
  static readonly provide = 'agentClock'
  constructor(ctx: Context) {
    super(ctx, AgentClockService.provide)
  }
  abstract readonly now: AgentClock['now']
  abstract readonly waitUntil: AgentClock['waitUntil']
}
export const agentClockKey = AgentClockService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentInstanceHostService<P> extends Service implements AgentInstanceHost<P> {
  static readonly provide = 'agentInstanceHost'
  constructor(ctx: Context) {
    super(ctx, AgentInstanceHostService.provide)
  }
  abstract readonly reserve: AgentInstanceHost<P>['reserve']
  abstract readonly publish: AgentInstanceHost<P>['publish']
  abstract readonly withdraw: AgentInstanceHost<P>['withdraw']
  abstract readonly directory: AgentInstanceHost<P>['directory']
  abstract route(tenant: TenantId, instance: AgentInstanceId): AgentLocalRoute<P> | null
}
export const agentInstanceHostKey = AgentInstanceHostService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentPublicationAuthorityService<P>
  extends Service
  implements AgentPublicationAuthority<P>
{
  static readonly provide = 'agentPublicationAuthority'
  constructor(ctx: Context) {
    super(ctx, AgentPublicationAuthorityService.provide)
  }
  abstract readonly check: AgentPublicationAuthority<P>['check']
}
export const agentPublicationAuthorityKey = AgentPublicationAuthorityService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentExecutionRecoveryService<P>
  extends Service
  implements AgentExecutionRecovery<P>
{
  static readonly provide = 'agentExecutionRecovery'
  constructor(ctx: Context) {
    super(ctx, AgentExecutionRecoveryService.provide)
  }
  abstract readonly query: AgentExecutionRecovery<P>['query']
  abstract readonly status: AgentExecutionRecovery<P>['status']
  abstract readonly reconcile: AgentExecutionRecovery<P>['reconcile']
  abstract readonly detach: AgentExecutionRecovery<P>['detach']
  abstract readonly handOver: AgentExecutionRecovery<P>['handOver']
  abstract readonly contact: AgentExecutionRecovery<P>['contact']
}
export const agentExecutionRecoveryKey = AgentExecutionRecoveryService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentJournalEntriesService<P>
  extends Service
  implements AgentJournalEntries<P>
{
  static readonly provide = 'agentJournalEntries'
  constructor(ctx: Context) {
    super(ctx, AgentJournalEntriesService.provide)
  }
  abstract readonly record: AgentJournalEntries<P>['record']
  abstract readonly read: AgentJournalEntries<P>['read']
  abstract readonly receivedOf: AgentJournalEntries<P>['receivedOf']
}
export const agentJournalEntriesKey = AgentJournalEntriesService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentReceivedCommitsService<P, B extends ContentBlock>
  extends Service
  implements AgentReceivedCommits<P, B>
{
  static readonly provide = 'agentReceivedCommits'
  constructor(ctx: Context) {
    super(ctx, AgentReceivedCommitsService.provide)
  }
  abstract readonly commit: AgentReceivedCommits<P, B>['commit']
  abstract readonly query: AgentReceivedCommits<P, B>['query']
}
export const agentReceivedCommitsKey = AgentReceivedCommitsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentReceivedRecordsService<P>
  extends Service
  implements AgentReceivedRecords<P>
{
  static readonly provide = 'agentReceivedRecords'
  constructor(ctx: Context) {
    super(ctx, AgentReceivedRecordsService.provide)
  }
  abstract readonly query: AgentReceivedRecords<P>['query']
}
export const agentReceivedRecordsKey = AgentReceivedRecordsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class ModelReceptionTargetsService<P>
  extends Service
  implements ModelReceptionTargets<P>
{
  static readonly provide = 'agentModelReceptionTargets'
  constructor(ctx: Context) {
    super(ctx, ModelReceptionTargetsService.provide)
  }
  abstract readonly forExecution: ModelReceptionTargets<P>['forExecution']
  abstract readonly resolve: ModelReceptionTargets<P>['resolve']
}
export const agentModelReceptionTargetsKey = ModelReceptionTargetsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class ToolReceptionTargetsService<P>
  extends Service
  implements ToolReceptionTargets<P>
{
  static readonly provide = 'agentToolReceptionTargets'
  constructor(ctx: Context) {
    super(ctx, ToolReceptionTargetsService.provide)
  }
  abstract readonly forExecution: ToolReceptionTargets<P>['forExecution']
  abstract readonly resolve: ToolReceptionTargets<P>['resolve']
}
export const agentToolReceptionTargetsKey = ToolReceptionTargetsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentExecutionControlService<P>
  extends Service
  implements AgentExecutionControl<P>
{
  static readonly provide = 'agentExecutionControl'
  constructor(ctx: Context) {
    super(ctx, AgentExecutionControlService.provide)
  }
  abstract readonly control: AgentExecutionControl<P>['control']
}
export const agentExecutionControlKey = AgentExecutionControlService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentNestedActionsService<P>
  extends Service
  implements NestedActionAdmission<P>
{
  static readonly provide = 'agentNestedActions'
  constructor(ctx: Context) {
    super(ctx, AgentNestedActionsService.provide)
  }
  abstract readonly admit: NestedActionAdmission<P>['admit']
}
export const agentNestedActionsKey = AgentNestedActionsService.provide

/** @owner packages/agent/agent-cordis-contract */
export abstract class AgentInstanceProvisionService<P>
  extends Service
  implements AgentInstanceProvision<P>
{
  static readonly provide = 'agentInstanceProvision'
  constructor(ctx: Context) {
    super(ctx, AgentInstanceProvisionService.provide)
  }
  abstract readonly acquire: AgentInstanceProvision<P>['acquire']
}
export const agentInstanceProvisionKey = AgentInstanceProvisionService.provide

type RetirementReason = 'withdrawn' | 'contributor-removed' | 'superseded'

type Entry = {
  readonly id: AgentRegistrationId
  readonly tenant: TenantId
  readonly instance: AgentInstanceId
  readonly instanceKey: string
  readonly generation: number
  readonly fiber: WeakRef<Context['fiber']>
  readonly operationKey: string
  readonly inputText: string
  drop: () => unknown
  state: RegistrationState
  hint: RetirementReason | undefined
  announced: Promise<void> | undefined
}

type Admission =
  | Readonly<{ kind: 'refused'; failure: Failure }>
  | Readonly<{ kind: 'recognised'; registration: Registration }>
  | Readonly<{ kind: 'entered'; record: Entry; superseded: Entry | undefined }>

type Reached =
  | Readonly<{ kind: 'route'; route: AgentLocalRoute<unknown> }>
  | Readonly<{ kind: 'no-live-route' }>

const owner = 'agentInstances'

const unavailable = (source: string, diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: source,
  diagnostic,
})

function guarded<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

function causeOf(error: unknown): string {
  return guarded(() => String(error)) ?? 'a thrown value that has no text'
}

const invalidInput = (reason: string): Failure => ({ kind: 'invalid', field: 'input', reason })

type MemberJudgment = (
  value: unknown,
) => Outcome<unknown, Readonly<{ field: string; reason: string }>>

const registrationMembers: Readonly<Record<string, MemberJudgment>> = {
  instance: decodeAgentInstanceId,
  operation: decodeAgentOperationId,
  scope: judgeEvidence,
}
const withdrawalMembers: Readonly<Record<string, MemberJudgment>> = {
  instance: decodeAgentInstanceId,
  operation: decodeAgentOperationId,
  registration: decodeAgentRegistrationId,
}
const reachMembers: Readonly<Record<string, MemberJudgment>> = { instance: decodeAgentInstanceId }

function validated(
  input: Readonly<{ tenant: TenantId }>,
  members: Readonly<Record<string, MemberJudgment>>,
): Outcome<string, Failure> {
  try {
    const tenant = tenantCodec.encode(input.tenant)
    if (!tenant.ok) return fail(invalidInput('the tenant was not made by the identity parser'))
    for (const [field, judge] of Object.entries(members)) {
      const judged = judge(Reflect.get(input, field))
      if ('failure' in judged) {
        const { field: rule, reason } = judged.failure
        return fail({ kind: 'invalid', field, reason: `${rule}: ${reason}` })
      }
    }
    return succeed(tenant.value)
  } catch {
    return fail(invalidInput('the input cannot be read'))
  }
}

function dataText(value: unknown): string | undefined {
  return guarded(() =>
    JSON.stringify(value, (_name, member: unknown) =>
      typeof member === 'object' && member !== null && !Array.isArray(member)
        ? Object.fromEntries(
            Object.entries(member).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
          )
        : member,
    ),
  )
}

function keyOf(tenant: string, member: string): string {
  return JSON.stringify([tenant, member])
}

type EntryKeys = Readonly<{ instance: string; operation: string; text: string }>

function keysOf<P>(input: AgentRegistrationInput<P>, tenant: string): EntryKeys | undefined {
  const text = dataText([input.principal, input.instance, input.scope, input.state])
  if (text === undefined) return undefined
  return {
    instance: keyOf(tenant, input.instance),
    operation: keyOf(tenant, input.operation),
    text,
  }
}

function enterFailure(error: unknown): Failure {
  return error instanceof CordisError && error.code === 'INACTIVE_EFFECT'
    ? unavailable(owner, 'the calling fiber has ended')
    : unavailable(owner, `the registration could not be entered: ${causeOf(error)}`)
}

function mintRegistration(): AgentRegistrationId | undefined {
  const decoded = decodeAgentRegistrationId(randomBytes(16).toString('hex'))
  return 'ok' in decoded ? decoded.ok : undefined
}

function createDirectory<P>(ctx: Context, authority: AgentPublicationAuthority<P>) {
  const { records, live, operations, generations, keepWithdrawn } = entryTables<Entry>()

  const view = (record: Entry): Registration => ({
    registration: record.id,
    state: record.state,
  })

  const recordCause = (provider: string, error: unknown) =>
    ctx.logger('agent-cordis-contract').error(`${provider} threw: ${causeOf(error)}`)

  // The tell comes after the removal is whole, so a listener that calls back into the directory
  // sees the state after the removal. A listener failure is logged and changes no answer.
  function announce(record: Entry, reason: RetirementReason): Promise<void> {
    record.announced = (async () => {
      try {
        await ctx.parallel(
          'agent-cordis-contract/instance-retired',
          record.tenant,
          record.instance,
          record.generation,
          reason,
        )
      } catch (error) {
        const failures = error instanceof AggregateError ? error.errors.length : 1
        ctx
          .logger('agent-cordis-contract')
          .error(
            `${failures} listener(s) of instance-retired failed (${reason}, generation ${record.generation})`,
          )
      }
    })()
    return record.announced
  }

  // The one removal: withdrawal, supersession and fiber unload all reach it and the first wins.
  // It only changes the tables and never yields.
  function retire(record: Entry, reason: RetirementReason): RetirementReason | undefined {
    if (record.state === 'withdrawn') return undefined
    live.delete(record.instanceKey)
    record.state = 'withdrawn'
    keepWithdrawn(record)
    return reason
  }

  async function release(entry: Entry): Promise<void> {
    try {
      await entry.drop()
    } catch {
      ctx.logger('agent-cordis-contract').error('the effect of a registration did not end cleanly')
    }
  }

  function removeWithFiber(record: Entry): void {
    record.drop = nothing
    const reason = retire(record, record.hint ?? 'contributor-removed')
    if (reason !== undefined) void announce(record, reason)
  }

  function check(
    input: AgentRegistrationInput<P> | AgentWithdrawalInput<P>,
    caller: Context,
  ): Failure | undefined {
    try {
      const checked = authority.check(input, caller)
      if ('ok' in checked) return undefined
      if ('failure' in checked) return checked.failure
    } catch (error) {
      recordCause('agentPublicationAuthority', error)
    }
    return unavailable('agentPublicationAuthority', 'the publication authority gave no answer')
  }

  // `admit` never yields: the authority is asked, the keys are checked and the entry replaces the
  // old one in one step, so the answer cannot go stale in between.
  function admit(
    caller: Context,
    input: AgentRegistrationInput<P>,
    keys: EntryKeys,
    drop: () => unknown,
  ): Admission {
    const refused = check(input, caller)
    if (refused !== undefined) return { kind: 'refused', failure: refused }
    const held = operations.get(keys.operation)
    if (held !== undefined)
      return held.fiber.deref() === caller.fiber && held.inputText === keys.text
        ? { kind: 'recognised', registration: view(held) }
        : { kind: 'refused', failure: { kind: 'conflict', operation: input.operation } }
    const id = mintRegistration()
    if (id === undefined)
      return {
        kind: 'refused',
        failure: unavailable(owner, 'no registration identity could be made'),
      }
    const generation = (generations.get(keys.instance) ?? 0) + 1
    const record: Entry = {
      id,
      tenant: input.tenant,
      instance: input.instance,
      instanceKey: keys.instance,
      generation,
      fiber: new WeakRef(caller.fiber),
      operationKey: keys.operation,
      inputText: keys.text,
      drop,
      state: 'published',
      hint: undefined,
      announced: undefined,
    }
    const superseded = live.get(keys.instance)
    if (superseded !== undefined) retire(superseded, 'superseded')
    generations.set(keys.instance, generation)
    live.set(keys.instance, record)
    records.set(id, record)
    operations.set(keys.operation, record)
    return { kind: 'entered', record, superseded }
  }

  function enter(caller: Context, input: AgentRegistrationInput<P>, keys: EntryKeys): Admission {
    const call: { admission?: Admission; remove?: () => unknown } = {}
    const drop = () => call.remove?.()
    call.remove = caller.effect(() => {
      const admission = admit(caller, input, keys, drop)
      call.admission = admission
      return admission.kind === 'entered'
        ? () => removeWithFiber(admission.record)
        : () => undefined
    })
    const { admission } = call
    if (admission === undefined)
      return { kind: 'refused', failure: unavailable(owner, 'the registration effect did not run') }
    if (admission.kind !== 'entered') drop()
    return admission
  }

  async function register(caller: Context, input: AgentRegistrationInput<P>): Reply<Registration> {
    const tenant = validated(input, registrationMembers)
    if ('failure' in tenant) return tenant
    const keys = guarded(() => keysOf(input, tenant.ok))
    if (keys === undefined) return fail(invalidInput('the data cannot be written as JSON'))
    let admission: Admission
    try {
      admission = enter(caller, input, keys)
    } catch (error) {
      return fail(enterFailure(error))
    }
    if (admission.kind === 'refused') return fail(admission.failure)
    if (admission.kind === 'recognised') return succeed(admission.registration)
    const { record, superseded } = admission
    if (superseded !== undefined) {
      await release(superseded)
      await announce(superseded, 'superseded')
    }
    return succeed(view(record))
  }

  async function withdraw(caller: Context, input: AgentWithdrawalInput<P>): Reply<Registration> {
    const tenant = validated(input, withdrawalMembers)
    if ('failure' in tenant) return tenant
    const refused = check(input, caller)
    if (refused !== undefined) return fail(refused)
    const record = records.get(input.registration)
    if (record === undefined || record.instanceKey !== keyOf(tenant.ok, input.instance))
      return fail({ kind: 'denied', action: 'withdraw' })
    if (record.state !== 'withdrawn') {
      record.state = 'withdrawing'
      record.hint = 'withdrawn'
      await release(record)
    }
    await record.announced
    return succeed(view(record))
  }

  async function qualify(
    input: Parameters<AgentDirectory<P>['resolve']>[0],
    operation: Extract<AgentAccessOperation, 'resolve' | 'connect'>,
  ): Promise<Failure | undefined> {
    let accessCheck: Context['agentAccessCheck']
    try {
      accessCheck = ctx.agentAccessCheck
    } catch (error) {
      recordCause('agentAccessCheck', error)
      return unavailable('agentAccessCheck', 'the directory cannot reach an access check')
    }
    try {
      const decision = await accessCheck.check({
        access: { principal: input.principal, tenant: input.tenant },
        operation,
        target: { kind: 'instance', instance: input.instance },
      })
      if (decision.kind === 'allowed') return undefined
      if (decision.kind === 'denied') return { kind: 'denied', action: operation }
      if (decision.kind === 'unavailable')
        return unavailable('agentAccessCheck', decision.diagnostic)
    } catch (error) {
      recordCause('agentAccessCheck', error)
    }
    return unavailable('agentAccessCheck', 'the access check gave no answer')
  }

  function route(tenant: TenantId, instance: AgentInstanceId): Outcome<Reached, Failure> {
    const host = ctx.get('agentInstanceHost')
    if (host === undefined)
      return fail(unavailable('agentInstanceHost', 'no host provides the instance route'))
    try {
      const local = host.route(tenant, instance)
      return succeed(local === null ? { kind: 'no-live-route' } : { kind: 'route', route: local })
    } catch (error) {
      recordCause('agentInstanceHost', error)
      return fail(unavailable('agentInstanceHost', 'the host failed to give the instance route'))
    }
  }

  // The table is read again after the access check: the entry can end while the check answers.
  async function reach(
    input: Parameters<AgentDirectory<P>['resolve']>[0],
    operation: Extract<AgentAccessOperation, 'resolve' | 'connect'>,
  ): Promise<Outcome<Reached, Failure>> {
    const tenant = validated(input, reachMembers)
    if ('failure' in tenant) return tenant
    const key = keyOf(tenant.ok, input.instance)
    if (!live.has(key)) return fail({ kind: 'denied', action: operation })
    const refused = await qualify(input, operation)
    if (refused !== undefined) return fail(refused)
    const record = live.get(key)
    if (record === undefined) return fail({ kind: 'denied', action: operation })
    if (record.state !== 'published') return succeed({ kind: 'no-live-route' })
    return route(input.tenant, input.instance)
  }

  return {
    register,
    withdraw,
    async resolve(input: Parameters<AgentDirectory<P>['resolve']>[0]) {
      const reached = await reach(input, 'resolve')
      if ('failure' in reached) return reached
      return reached.ok.kind === 'route'
        ? succeed(reached.ok.route.runtime)
        : fail(unavailable(owner, 'the instance has no live route'))
    },
    async connect(input: Parameters<AgentDirectory<P>['connect']>[0]) {
      const reached = await reach(input, 'connect')
      if ('failure' in reached) return reached
      return succeed(
        reached.ok.kind === 'route'
          ? ({ kind: 'live', handle: reached.ok.route.observation } as const)
          : ({ kind: 'no-live-route' } as const),
      )
    },
  }
}

/**
 * The directory of Agent instances. The host that runs an instance registers it for one tenant and
 * instance through `register`, and `resolve` and `connect` serve the objects that the host
 * gives for it. The state stays in the closure built by the constructor and not on the instance,
 * because every property of the instance is reachable by any plugin that can read
 * `ctx.agentInstances`. `register` and `withdraw` are plain functions so that Cordis binds
 * `this.ctx` to the calling plugin: a registration then ends with the fiber of the caller.
 * @owner packages/agent/agent-cordis-contract
 */
export class AgentInstancesService<P> extends Service implements AgentDirectory<P> {
  static readonly provide = 'agentInstances'

  readonly resolve: AgentDirectory<P>['resolve']
  readonly connect: AgentDirectory<P>['connect']
  readonly register: (input: AgentRegistrationInput<P>) => Reply<Registration>
  readonly withdraw: (input: AgentWithdrawalInput<P>) => Reply<Registration>

  constructor(ctx: Context, authority: AgentPublicationAuthority<P>) {
    super(ctx, AgentInstancesService.provide)
    const directory = createDirectory(ctx, authority)
    this.resolve = input => directory.resolve(input)
    this.connect = input => directory.connect(input)
    this.register = function (this: AgentInstancesService<P> | undefined, input) {
      return this === undefined
        ? Promise.resolve(fail(unavailable(owner, 'register was called without its service')))
        : directory.register(this.ctx, input)
    }
    this.withdraw = function (this: AgentInstancesService<P> | undefined, input) {
      return this === undefined
        ? Promise.resolve(fail(unavailable(owner, 'withdraw was called without its service')))
        : directory.withdraw(this.ctx, input)
    }
  }
}
export const agentInstancesKey = AgentInstancesService.provide

const emptyConfig = {
  '~standard': {
    version: 1 as const,
    vendor: 'agent-cordis-contract',
    validate(
      value: unknown,
    ): { issues?: never; value: {} } | { value?: never; issues: { message: string }[] } {
      if (value === undefined || value === null) return { value: {} }
      if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)
        return { value: {} }
      return { issues: [{ message: 'configuration accepts no fields' }] }
    },
  },
}

export const agentInstancesPlugin = {
  name: 'agentInstances',
  Config: emptyConfig,
  inject: ['agentPublicationAuthority', 'agentAccessCheck'],
  apply(ctx: Context) {
    new AgentInstancesService(ctx, ctx.agentPublicationAuthority)
  },
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    agentJournal: AgentJournalService<unknown>
    agentLoopJournal: LoopJournalService<unknown>
    agentAccessCheck: AgentAccessCheckService<unknown>
    agentModelSelection: ModelSelectionService<unknown>
    agentLoopSelection: LoopSelectionService<unknown>
    agentLoopDefinitions: LoopDefinitionsService<unknown>
    agentLoopGraphs: LoopGraphsService<unknown>
    agentActionAdmission: ActionAdmissionService<unknown>
    agentDecisionCards: DecisionCardsService<unknown>
    agentMessageHandoff: MessageHandoffService<unknown>
    agentExtensions: ExtensionImplementationsService<unknown>
    agentAdoptions: AgentAdoptionsService<unknown>
    agentConditions: CurrentConditionsService<unknown>
    agentRunCancels: RunCancelsService<unknown>
    agentRequests: RequestPreparationService<unknown>
    agentCompaction: ContextCompactionService<unknown>
    agentCompactionInputs: CompactionInputStoreService<unknown>
    agentMaterials: AgentMaterialsService<unknown, ContentBlock>
    agentReads: RegisteredReadsService<unknown>
    agentCacheWarmth: CacheWarmthService<unknown>
    agentClock: AgentClockService
    agentInstanceHost: AgentInstanceHostService<unknown>
    agentPublicationAuthority: AgentPublicationAuthorityService<unknown>
    agentExecutionRecovery: AgentExecutionRecoveryService<unknown>
    agentJournalEntries: AgentJournalEntriesService<unknown>
    agentReceivedCommits: AgentReceivedCommitsService<unknown, ContentBlock>
    agentReceivedRecords: AgentReceivedRecordsService<unknown>
    agentModelReceptionTargets: ModelReceptionTargetsService<unknown>
    agentToolReceptionTargets: ToolReceptionTargetsService<unknown>
    agentExecutionControl: AgentExecutionControlService<unknown>
    agentNestedActions: AgentNestedActionsService<unknown>
    agentInstances: AgentInstancesService<unknown>
    agentInstanceProvision: AgentInstanceProvisionService<unknown>
  }
  interface Events {
    /**
     * One registration of an Agent instance was removed. The payload has identities only.
     * It does not mean that an execution ended. The sender catches listener failures.
     *
     * @mode parallel
     * @param tenant - the tenant that owns the instance.
     * @param instance - the instance whose registration was removed.
     * @param generation - the publication generation of the removed registration.
     * @param reason - withdrawn, contributor-removed or superseded.
     */
    'agent-cordis-contract/instance-retired'(
      tenant: TenantId,
      instance: AgentInstanceId,
      generation: number,
      reason: 'withdrawn' | 'contributor-removed' | 'superseded',
    ): void
  }
}

/** The point of the category: each layer's held definitions are its items. */
export const agentDefinitionsPoint = heldPoint({
  name: 'agent.definitions',
  key: 'the definition name',
  summary: 'The Agent definitions each layer holds, by name.',
})

export const agentLoopsPoint = heldPoint({
  name: 'agent.loops',
  key: 'the loop definition name',
  summary: 'The loop definitions each layer holds, by name.',
})
