# @omne-harness/agent-cordis-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `AgentInstanceProvision` · `index.d.ts`
- `AgentInstanceSlotInput` · `index.d.ts`
- `AgentLocalRoute` · `index.d.ts`
- `AgentRegistrationInput` · `index.d.ts`
- `AgentWithdrawalInput` · `index.d.ts`

## 入口 `./cordis` · `cordis.d.ts`

- `ActionAdmissionService` · `cordis.d.ts`
- `AgentAccessCheckService` · `cordis.d.ts`
- `AgentAdoptionsService` · `cordis.d.ts`
- `AgentClockService` · `cordis.d.ts`
- `AgentExecutionControlService` · `cordis.d.ts`
- `AgentExecutionRecoveryService` · `cordis.d.ts`
- `AgentInstanceHostService` · `cordis.d.ts`
- `AgentInstanceProvisionService` · `cordis.d.ts`
- `AgentInstancesService` · `cordis.d.ts`
- `AgentJournalEntriesService` · `cordis.d.ts`
- `AgentJournalService` · `cordis.d.ts`
- `AgentLocalRoute` · `index.d.ts`
- `AgentMaterialsService` · `cordis.d.ts`
- `AgentNestedActionsService` · `cordis.d.ts`
- `AgentPublicationAuthority` · `cordis.d.ts`
- `AgentPublicationAuthorityService` · `cordis.d.ts`
- `AgentReceivedCommitsService` · `cordis.d.ts`
- `AgentReceivedRecordsService` · `cordis.d.ts`
- `AgentRegistrationInput` · `index.d.ts`
- `AgentWithdrawalInput` · `index.d.ts`
- `CacheWarmthService` · `cordis.d.ts`
- `CompactionInputStoreService` · `cordis.d.ts`
- `ContextCompactionService` · `cordis.d.ts`
- `CurrentConditionsService` · `cordis.d.ts`
- `DecisionCardsService` · `cordis.d.ts`
- `ExtensionImplementationsService` · `cordis.d.ts`
- `LoopDefinitionsService` · `cordis.d.ts`
- `LoopGraphsService` · `cordis.d.ts`
- `LoopJournalService` · `cordis.d.ts`
- `LoopSelectionService` · `cordis.d.ts`
- `MessageHandoffService` · `cordis.d.ts`
- `ModelReceptionTargetsService` · `cordis.d.ts`
- `ModelSelectionService` · `cordis.d.ts`
- `RegisteredReadsService` · `cordis.d.ts`
- `RequestPreparationService` · `cordis.d.ts`
- `RunCancelsService` · `cordis.d.ts`
- `ToolReceptionTargetsService` · `cordis.d.ts`
- `agentAccessCheckKey` · `cordis.d.ts`
- `agentActionAdmissionKey` · `cordis.d.ts`
- `agentAdoptionsKey` · `cordis.d.ts`
- `agentCacheWarmthKey` · `cordis.d.ts`
- `agentClockKey` · `cordis.d.ts`
- `agentCompactionInputsKey` · `cordis.d.ts`
- `agentCompactionKey` · `cordis.d.ts`
- `agentConditionsKey` · `cordis.d.ts`
- `agentDecisionCardsKey` · `cordis.d.ts`
- `agentDefinitionsPoint` · `cordis.d.ts`
- `agentExecutionControlKey` · `cordis.d.ts`
- `agentExecutionRecoveryKey` · `cordis.d.ts`
- `agentExtensionsKey` · `cordis.d.ts`
- `agentInstanceHostKey` · `cordis.d.ts`
- `agentInstanceProvisionKey` · `cordis.d.ts`
- `agentInstancesKey` · `cordis.d.ts`
- `agentInstancesPlugin` · `cordis.d.ts`
- `agentJournalEntriesKey` · `cordis.d.ts`
- `agentJournalKey` · `cordis.d.ts`
- `agentLoopDefinitionsKey` · `cordis.d.ts`
- `agentLoopGraphsKey` · `cordis.d.ts`
- `agentLoopJournalKey` · `cordis.d.ts`
- `agentLoopSelectionKey` · `cordis.d.ts`
- `agentLoopsPoint` · `cordis.d.ts`
- `agentMaterialsKey` · `cordis.d.ts`
- `agentMessageHandoffKey` · `cordis.d.ts`
- `agentModelReceptionTargetsKey` · `cordis.d.ts`
- `agentModelSelectionKey` · `cordis.d.ts`
- `agentNestedActionsKey` · `cordis.d.ts`
- `agentPublicationAuthorityKey` · `cordis.d.ts`
- `agentReadsKey` · `cordis.d.ts`
- `agentReceivedCommitsKey` · `cordis.d.ts`
- `agentReceivedRecordsKey` · `cordis.d.ts`
- `agentRequestsKey` · `cordis.d.ts`
- `agentRunCancelsKey` · `cordis.d.ts`
- `agentToolReceptionTargetsKey` · `cordis.d.ts`

## 入口 `./testing` · `testing.d.ts`

- `AgentInstanceProvision` · `index.d.ts`
- `AgentInstanceProvisionCase` · `testing-provision-conformance.d.ts`
- `AgentInstanceProvisionFixture` · `testing-provision-conformance.d.ts`
- `AgentInstanceSlotInput` · `index.d.ts`
- `MemoryInstanceProvision` · `testing-provision.d.ts`
- `MemoryInstanceProvisionInput` · `testing-provision.d.ts`
- `ProvisionOperation` · `testing-provision.d.ts`
- `agentInstanceProvisionConformance` · `testing-provision-conformance.d.ts`
- `createMemoryInstanceProvision` · `testing-provision.d.ts`

## 声明文件 `cordis.d.ts`

```ts
import { type Context, Service } from '@deepseek-ai/cordis';
import { type ActionAdmission, type AgentAccessCheck, type AgentAdoptions, type AgentClock, type CacheWarmth, type AgentDirectory, type AgentExecutionControl, type AgentExecutionRecovery, type AgentInstanceHost, type AgentInstanceId, type AgentJournal, type AgentJournalEntries, type AgentMaterials, type AgentReceivedCommits, type AgentReceivedRecords, type CurrentConditions, type RunCancels, type CompactionInputStore, type ContextCompaction, type DecisionCards, type ExtensionImplementations, type Failure, type MessageHandoff, type ModelReceptionTargets, type ToolReceptionTargets, type AgentLoopJournal, type LoopDefinitions, type LoopGraphs, type LoopSelection, type ModelSelection, type NestedActionAdmission, type RegisteredReads, type Registration, type RequestPreparation, type Reply } from '@omne-harness/agent-contract';
import type { ContentBlock } from '@omne-harness/content-block';
import { type TenantId } from '@omne-harness/legal-identity';
import { type Outcome } from '@omne-harness/operation-result';
import type { AgentInstanceProvision, AgentLocalRoute, AgentRegistrationInput, AgentWithdrawalInput } from './index.ts';
export type { AgentLocalRoute, AgentRegistrationInput, AgentWithdrawalInput } from './index.ts';
export interface AgentPublicationAuthority<P> {
    check(input: AgentRegistrationInput<P> | AgentWithdrawalInput<P>, caller: Context): Outcome<void, Failure>;
}
export declare abstract class AgentJournalService<P> extends Service implements AgentJournal<P> {
    static readonly provide = "agentJournal";
    constructor(ctx: Context);
    abstract readonly attach: AgentJournal<P>['attach'];
    abstract readonly detach: AgentJournal<P>['detach'];
    abstract readonly submit: AgentJournal<P>['submit'];
    abstract readonly control: AgentJournal<P>['control'];
    abstract readonly acknowledge: AgentJournal<P>['acknowledge'];
    abstract readonly abandon: AgentJournal<P>['abandon'];
    abstract readonly recordResult: AgentJournal<P>['recordResult'];
    abstract readonly recordControl: AgentJournal<P>['recordControl'];
    abstract readonly inputs: AgentJournal<P>['inputs'];
    abstract readonly reach: AgentJournal<P>['reach'];
    abstract readonly query: AgentJournal<P>['query'];
    abstract readonly inputAcceptance: AgentJournal<P>['inputAcceptance'];
    abstract readonly output: AgentJournal<P>['output'];
    abstract readonly capabilities: AgentJournal<P>['capabilities'];
}
export declare const agentJournalKey = "agentJournal";
export declare abstract class LoopJournalService<P> extends Service implements AgentLoopJournal<P> {
    static readonly provide = "agentLoopJournal";
    constructor(ctx: Context);
    abstract readonly openLoop: AgentLoopJournal<P>['openLoop'];
    abstract readonly appendLoop: AgentLoopJournal<P>['appendLoop'];
    abstract readonly loadLoop: AgentLoopJournal<P>['loadLoop'];
}
export declare const agentLoopJournalKey = "agentLoopJournal";
export declare abstract class AgentAccessCheckService<P> extends Service implements AgentAccessCheck<P> {
    static readonly provide = "agentAccessCheck";
    constructor(ctx: Context);
    abstract readonly check: AgentAccessCheck<P>['check'];
}
export declare const agentAccessCheckKey = "agentAccessCheck";
export declare abstract class ModelSelectionService<P> extends Service implements ModelSelection<P> {
    static readonly provide = "agentModelSelection";
    constructor(ctx: Context);
    abstract readonly select: ModelSelection<P>['select'];
}
export declare const agentModelSelectionKey = "agentModelSelection";
export declare abstract class LoopSelectionService<P> extends Service implements LoopSelection<P> {
    static readonly provide = "agentLoopSelection";
    constructor(ctx: Context);
    abstract readonly read: LoopSelection<P>['read'];
}
export declare const agentLoopSelectionKey = "agentLoopSelection";
export declare abstract class LoopDefinitionsService<P> extends Service implements LoopDefinitions<P> {
    static readonly provide = "agentLoopDefinitions";
    constructor(ctx: Context);
    abstract readonly resolve: LoopDefinitions<P>['resolve'];
    abstract readonly facts: LoopDefinitions<P>['facts'];
}
export declare const agentLoopDefinitionsKey = "agentLoopDefinitions";
export declare abstract class LoopGraphsService<P> extends Service implements LoopGraphs<P> {
    static readonly provide = "agentLoopGraphs";
    constructor(ctx: Context);
    abstract readonly read: LoopGraphs<P>['read'];
}
export declare const agentLoopGraphsKey = "agentLoopGraphs";
export declare abstract class ActionAdmissionService<P> extends Service implements ActionAdmission<P> {
    static readonly provide = "agentActionAdmission";
    constructor(ctx: Context);
    abstract readonly admit: ActionAdmission<P>['admit'];
}
export declare const agentActionAdmissionKey = "agentActionAdmission";
export declare abstract class DecisionCardsService<P> extends Service implements DecisionCards<P> {
    static readonly provide = "agentDecisionCards";
    constructor(ctx: Context);
    abstract readonly present: DecisionCards<P>['present'];
    abstract readonly lookup: DecisionCards<P>['lookup'];
    abstract readonly read: DecisionCards<P>['read'];
    abstract readonly invalidate: DecisionCards<P>['invalidate'];
    abstract readonly changes: DecisionCards<P>['changes'];
}
export declare const agentDecisionCardsKey = "agentDecisionCards";
export declare abstract class MessageHandoffService<P> extends Service implements MessageHandoff<P> {
    static readonly provide = "agentMessageHandoff";
    constructor(ctx: Context);
    abstract readonly prepare: MessageHandoff<P>['prepare'];
    abstract readonly lookup: MessageHandoff<P>['lookup'];
    abstract readonly exclude: MessageHandoff<P>['exclude'];
}
export declare const agentMessageHandoffKey = "agentMessageHandoff";
export declare abstract class ExtensionImplementationsService<P> extends Service implements ExtensionImplementations<P> {
    static readonly provide = "agentExtensions";
    constructor(ctx: Context);
    abstract readonly resolve: ExtensionImplementations<P>['resolve'];
}
export declare const agentExtensionsKey = "agentExtensions";
export declare abstract class AgentAdoptionsService<P> extends Service implements AgentAdoptions<P> {
    static readonly provide = "agentAdoptions";
    constructor(ctx: Context);
    abstract readonly resolve: AgentAdoptions<P>['resolve'];
    readonly named: NonNullable<AgentAdoptions<P>['named']>;
}
export declare const agentAdoptionsKey = "agentAdoptions";
export declare abstract class CurrentConditionsService<P> extends Service implements CurrentConditions<P> {
    static readonly provide = "agentConditions";
    constructor(ctx: Context);
    abstract readonly read: CurrentConditions<P>['read'];
}
export declare const agentConditionsKey = "agentConditions";
export declare abstract class RunCancelsService<P> extends Service implements RunCancels<P> {
    static readonly provide = "agentRunCancels";
    constructor(ctx: Context);
    abstract readonly request: RunCancels<P>['request'];
}
export declare const agentRunCancelsKey = "agentRunCancels";
export declare abstract class RequestPreparationService<P> extends Service implements RequestPreparation<P> {
    static readonly provide = "agentRequests";
    constructor(ctx: Context);
    abstract readonly prepare: RequestPreparation<P>['prepare'];
    abstract readonly assessCompaction: RequestPreparation<P>['assessCompaction'];
    abstract readonly resume: RequestPreparation<P>['resume'];
    abstract readonly prepareOpening: RequestPreparation<P>['prepareOpening'];
}
export declare const agentRequestsKey = "agentRequests";
export declare abstract class ContextCompactionService<P> extends Service implements ContextCompaction<P> {
    static readonly provide = "agentCompaction";
    constructor(ctx: Context);
    abstract readonly settled: ContextCompaction<P>['settled'];
    abstract readonly admit: ContextCompaction<P>['admit'];
    abstract readonly inspect: ContextCompaction<P>['inspect'];
    abstract readonly cancel: ContextCompaction<P>['cancel'];
    abstract readonly acknowledge: ContextCompaction<P>['acknowledge'];
}
export declare const agentCompactionKey = "agentCompaction";
export declare abstract class CompactionInputStoreService<P> extends Service implements CompactionInputStore<P> {
    static readonly provide = "agentCompactionInputs";
    constructor(ctx: Context);
    abstract readonly read: CompactionInputStore<P>['read'];
    abstract readonly freeze: CompactionInputStore<P>['freeze'];
}
export declare const agentCompactionInputsKey = "agentCompactionInputs";
export declare abstract class AgentMaterialsService<P, B extends ContentBlock> extends Service implements AgentMaterials<P, B> {
    static readonly provide = "agentMaterials";
    constructor(ctx: Context);
    abstract readonly preserve: AgentMaterials<P, B>['preserve'];
    abstract readonly read: AgentMaterials<P, B>['read'];
    abstract readonly describe: AgentMaterials<P, B>['describe'];
}
export declare const agentMaterialsKey = "agentMaterials";
export declare abstract class RegisteredReadsService<P> extends Service implements RegisteredReads<P> {
    static readonly provide = "agentReads";
    constructor(ctx: Context);
    abstract readonly read: RegisteredReads<P>['read'];
    abstract readonly lookup: RegisteredReads<P>['lookup'];
}
export declare const agentReadsKey = "agentReads";
export declare abstract class CacheWarmthService<P> extends Service implements CacheWarmth<P> {
    static readonly provide = "agentCacheWarmth";
    constructor(ctx: Context);
    abstract readonly wish: CacheWarmth<P>['wish'];
}
export declare const agentCacheWarmthKey = "agentCacheWarmth";
export declare abstract class AgentClockService extends Service implements AgentClock {
    static readonly provide = "agentClock";
    constructor(ctx: Context);
    abstract readonly now: AgentClock['now'];
    abstract readonly waitUntil: AgentClock['waitUntil'];
}
export declare const agentClockKey = "agentClock";
export declare abstract class AgentInstanceHostService<P> extends Service implements AgentInstanceHost<P> {
    static readonly provide = "agentInstanceHost";
    constructor(ctx: Context);
    abstract readonly reserve: AgentInstanceHost<P>['reserve'];
    abstract readonly publish: AgentInstanceHost<P>['publish'];
    abstract readonly withdraw: AgentInstanceHost<P>['withdraw'];
    abstract readonly directory: AgentInstanceHost<P>['directory'];
    abstract route(tenant: TenantId, instance: AgentInstanceId): AgentLocalRoute<P> | null;
}
export declare const agentInstanceHostKey = "agentInstanceHost";
export declare abstract class AgentPublicationAuthorityService<P> extends Service implements AgentPublicationAuthority<P> {
    static readonly provide = "agentPublicationAuthority";
    constructor(ctx: Context);
    abstract readonly check: AgentPublicationAuthority<P>['check'];
}
export declare const agentPublicationAuthorityKey = "agentPublicationAuthority";
export declare abstract class AgentExecutionRecoveryService<P> extends Service implements AgentExecutionRecovery<P> {
    static readonly provide = "agentExecutionRecovery";
    constructor(ctx: Context);
    abstract readonly query: AgentExecutionRecovery<P>['query'];
    abstract readonly status: AgentExecutionRecovery<P>['status'];
    abstract readonly reconcile: AgentExecutionRecovery<P>['reconcile'];
    abstract readonly detach: AgentExecutionRecovery<P>['detach'];
    abstract readonly handOver: AgentExecutionRecovery<P>['handOver'];
    abstract readonly contact: AgentExecutionRecovery<P>['contact'];
}
export declare const agentExecutionRecoveryKey = "agentExecutionRecovery";
export declare abstract class AgentJournalEntriesService<P> extends Service implements AgentJournalEntries<P> {
    static readonly provide = "agentJournalEntries";
    constructor(ctx: Context);
    abstract readonly record: AgentJournalEntries<P>['record'];
    abstract readonly read: AgentJournalEntries<P>['read'];
    abstract readonly receivedOf: AgentJournalEntries<P>['receivedOf'];
}
export declare const agentJournalEntriesKey = "agentJournalEntries";
export declare abstract class AgentReceivedCommitsService<P, B extends ContentBlock> extends Service implements AgentReceivedCommits<P, B> {
    static readonly provide = "agentReceivedCommits";
    constructor(ctx: Context);
    abstract readonly commit: AgentReceivedCommits<P, B>['commit'];
    abstract readonly query: AgentReceivedCommits<P, B>['query'];
}
export declare const agentReceivedCommitsKey = "agentReceivedCommits";
export declare abstract class AgentReceivedRecordsService<P> extends Service implements AgentReceivedRecords<P> {
    static readonly provide = "agentReceivedRecords";
    constructor(ctx: Context);
    abstract readonly query: AgentReceivedRecords<P>['query'];
}
export declare const agentReceivedRecordsKey = "agentReceivedRecords";
export declare abstract class ModelReceptionTargetsService<P> extends Service implements ModelReceptionTargets<P> {
    static readonly provide = "agentModelReceptionTargets";
    constructor(ctx: Context);
    abstract readonly forExecution: ModelReceptionTargets<P>['forExecution'];
    abstract readonly resolve: ModelReceptionTargets<P>['resolve'];
}
export declare const agentModelReceptionTargetsKey = "agentModelReceptionTargets";
export declare abstract class ToolReceptionTargetsService<P> extends Service implements ToolReceptionTargets<P> {
    static readonly provide = "agentToolReceptionTargets";
    constructor(ctx: Context);
    abstract readonly forExecution: ToolReceptionTargets<P>['forExecution'];
    abstract readonly resolve: ToolReceptionTargets<P>['resolve'];
}
export declare const agentToolReceptionTargetsKey = "agentToolReceptionTargets";
export declare abstract class AgentExecutionControlService<P> extends Service implements AgentExecutionControl<P> {
    static readonly provide = "agentExecutionControl";
    constructor(ctx: Context);
    abstract readonly control: AgentExecutionControl<P>['control'];
}
export declare const agentExecutionControlKey = "agentExecutionControl";
export declare abstract class AgentNestedActionsService<P> extends Service implements NestedActionAdmission<P> {
    static readonly provide = "agentNestedActions";
    constructor(ctx: Context);
    abstract readonly admit: NestedActionAdmission<P>['admit'];
}
export declare const agentNestedActionsKey = "agentNestedActions";
export declare abstract class AgentInstanceProvisionService<P> extends Service implements AgentInstanceProvision<P> {
    static readonly provide = "agentInstanceProvision";
    constructor(ctx: Context);
    abstract readonly acquire: AgentInstanceProvision<P>['acquire'];
}
export declare const agentInstanceProvisionKey = "agentInstanceProvision";
export declare class AgentInstancesService<P> extends Service implements AgentDirectory<P> {
    static readonly provide = "agentInstances";
    readonly resolve: AgentDirectory<P>['resolve'];
    readonly connect: AgentDirectory<P>['connect'];
    readonly register: (input: AgentRegistrationInput<P>) => Reply<Registration>;
    readonly withdraw: (input: AgentWithdrawalInput<P>) => Reply<Registration>;
    constructor(ctx: Context, authority: AgentPublicationAuthority<P>);
}
export declare const agentInstancesKey = "agentInstances";
export declare const agentInstancesPlugin: {
    name: string;
    Config: {
        '~standard': {
            version: 1;
            vendor: string;
            validate(value: unknown): {
                issues?: never;
                value: {};
            } | {
                value?: never;
                issues: {
                    message: string;
                }[];
            };
        };
    };
    inject: string[];
    apply(ctx: Context): void;
};
declare module '@deepseek-ai/cordis' {
    interface Context {
        agentJournal: AgentJournalService<unknown>;
        agentLoopJournal: LoopJournalService<unknown>;
        agentAccessCheck: AgentAccessCheckService<unknown>;
        agentModelSelection: ModelSelectionService<unknown>;
        agentLoopSelection: LoopSelectionService<unknown>;
        agentLoopDefinitions: LoopDefinitionsService<unknown>;
        agentLoopGraphs: LoopGraphsService<unknown>;
        agentActionAdmission: ActionAdmissionService<unknown>;
        agentDecisionCards: DecisionCardsService<unknown>;
        agentMessageHandoff: MessageHandoffService<unknown>;
        agentExtensions: ExtensionImplementationsService<unknown>;
        agentAdoptions: AgentAdoptionsService<unknown>;
        agentConditions: CurrentConditionsService<unknown>;
        agentRunCancels: RunCancelsService<unknown>;
        agentRequests: RequestPreparationService<unknown>;
        agentCompaction: ContextCompactionService<unknown>;
        agentCompactionInputs: CompactionInputStoreService<unknown>;
        agentMaterials: AgentMaterialsService<unknown, ContentBlock>;
        agentReads: RegisteredReadsService<unknown>;
        agentCacheWarmth: CacheWarmthService<unknown>;
        agentClock: AgentClockService;
        agentInstanceHost: AgentInstanceHostService<unknown>;
        agentPublicationAuthority: AgentPublicationAuthorityService<unknown>;
        agentExecutionRecovery: AgentExecutionRecoveryService<unknown>;
        agentJournalEntries: AgentJournalEntriesService<unknown>;
        agentReceivedCommits: AgentReceivedCommitsService<unknown, ContentBlock>;
        agentReceivedRecords: AgentReceivedRecordsService<unknown>;
        agentModelReceptionTargets: ModelReceptionTargetsService<unknown>;
        agentToolReceptionTargets: ToolReceptionTargetsService<unknown>;
        agentExecutionControl: AgentExecutionControlService<unknown>;
        agentNestedActions: AgentNestedActionsService<unknown>;
        agentInstances: AgentInstancesService<unknown>;
        agentInstanceProvision: AgentInstanceProvisionService<unknown>;
    }
    interface Events {
        'agent-cordis-contract/instance-retired'(tenant: TenantId, instance: AgentInstanceId, generation: number, reason: 'withdrawn' | 'contributor-removed' | 'superseded'): void;
    }
}
export declare const agentDefinitionsPoint: Readonly<{
    name: string;
    tree: 'server';
    arity: 'keyed-one';
    keyFrom: null;
    key: string;
    gives: string;
    item: Readonly<{
        kind: 'data';
        fields: Readonly<Record<Exclude<keyof import("@omne-harness/assets").HeldItem, 'within' | 'valueAt' | 'from'>, 'string' | 'boolean'>>;
        shape: Readonly<{
            kind: string;
        }> & Readonly<Record<string, unknown>>;
    }>;
    trial: string;
    example: string;
    resolve: 'most-specific';
    binding: 'run';
    onError: string;
    version: number;
    revision: number;
    keys: 'private' | 'public';
    conformance: null;
    summary: string;
}>;
export declare const agentLoopsPoint: Readonly<{
    name: string;
    tree: 'server';
    arity: 'keyed-one';
    keyFrom: null;
    key: string;
    gives: string;
    item: Readonly<{
        kind: 'data';
        fields: Readonly<Record<Exclude<keyof import("@omne-harness/assets").HeldItem, 'within' | 'valueAt' | 'from'>, 'string' | 'boolean'>>;
        shape: Readonly<{
            kind: string;
        }> & Readonly<Record<string, unknown>>;
    }>;
    trial: string;
    example: string;
    resolve: 'most-specific';
    binding: 'run';
    onError: string;
    version: number;
    revision: number;
    keys: 'private' | 'public';
    conformance: null;
    summary: string;
}>;
```

## 声明文件 `entry-tables.d.ts`

```ts
type Kept = {
    readonly id: string;
    readonly instanceKey: string;
    readonly operationKey: string;
};
export declare const nothing: () => undefined;
export declare function entryTables<E extends Kept>(): {
    records: Map<string, E>;
    live: Map<string, E>;
    operations: Map<string, E>;
    generations: Map<string, number>;
    keepWithdrawn(entry: E): void;
};
export {};
```

## 声明文件 `index.d.ts`

```ts
import type { Access, Adoption, AgentHandle, AgentInstanceHost, AgentInstanceId, AgentRuntime, DurableEvidence, Registration, Reply } from '@omne-harness/agent-contract';
export type AgentLocalRoute<P> = Readonly<{
    runtime: AgentRuntime<P>;
    observation: AgentHandle<P>;
}>;
export type AgentRegistrationInput<P> = Parameters<AgentInstanceHost<P>['publish']>[0];
export type AgentWithdrawalInput<P> = Parameters<AgentInstanceHost<P>['withdraw']>[0];
export type AgentInstanceSlotInput<P> = Access<P> & Readonly<{
    scope: DurableEvidence;
    definition: Adoption;
}>;
export interface AgentInstanceProvision<P> {
    acquire(input: AgentInstanceSlotInput<P>): Reply<Readonly<{
        instance: AgentInstanceId;
        registration: Registration;
    }>>;
}
```

## 声明文件 `testing-provision-conformance.d.ts`

```ts
import type { Access, Adoption, AgentDirectory, AgentInstanceId, DurableEvidence } from '@omne-harness/agent-contract';
import type { AgentInstanceProvision } from './index.ts';
export type AgentInstanceProvisionCase = Readonly<{
    name: string;
    run: () => Promise<void>;
}>;
export interface AgentInstanceProvisionFixture<P> {
    readonly provision: AgentInstanceProvision<P>;
    readonly directory: AgentDirectory<P>;
    access(tenant: 'a' | 'b'): Access<P>;
    slot(variant: 'first' | 'other-definition'): Readonly<{
        scope: DurableEvidence;
        definition: Adoption;
    }>;
    idleOut(instance: AgentInstanceId): Promise<void>;
    busyOut(instance: AgentInstanceId): Promise<void>;
    live(): number;
    denyReserve(): void;
    denyHostPrincipal(): void;
    dispose?(): Promise<void> | void;
}
export declare function agentInstanceProvisionConformance<P>(open: () => AgentInstanceProvisionFixture<P> | Promise<AgentInstanceProvisionFixture<P>>): readonly AgentInstanceProvisionCase[];
```

## 声明文件 `testing-provision.d.ts`

```ts
import { type Access, type AgentDirectory, type AgentInstanceId, type AgentRuntime, type Failure, type Reply } from '@omne-harness/agent-contract';
import { type Outcome } from '@omne-harness/operation-result';
import type { AgentInstanceProvision, AgentInstanceSlotInput } from './index.ts';
export type ProvisionOperation = 'reserve' | 'publish' | 'quiesce';
export type MemoryInstanceProvisionInput<P> = Readonly<{
    create(slot: AgentInstanceSlotInput<P>, instance: AgentInstanceId): Reply<AgentRuntime<P>>;
    check?(access: Access<P>, operation: ProvisionOperation): Outcome<void, Failure>;
    hostPrincipal?: P;
}>;
export interface MemoryInstanceProvision<P> {
    readonly durability: 'none';
    readonly provision: AgentInstanceProvision<P>;
    readonly directory: AgentDirectory<P>;
    live(): number;
    setIdle(instance: AgentInstanceId, idle: boolean): void;
    reclaimIdle(): Promise<void>;
}
export declare function createMemoryInstanceProvision<P>(input: MemoryInstanceProvisionInput<P>): MemoryInstanceProvision<P>;
```

## 声明文件 `testing.d.ts`

```ts
export { createMemoryInstanceProvision, type MemoryInstanceProvision, type MemoryInstanceProvisionInput, type ProvisionOperation, } from './testing-provision.ts';
export { agentInstanceProvisionConformance, type AgentInstanceProvisionCase, type AgentInstanceProvisionFixture, } from './testing-provision-conformance.ts';
export type { AgentInstanceProvision, AgentInstanceSlotInput } from './index.ts';
```
