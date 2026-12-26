# @omne-harness/runtime-context-cordis-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `ApplyCommitResult` · 包 `@omne-harness/runtime-context-contract`
- `BindResult` · 包 `@omne-harness/runtime-context-contract`
- `CommitInput` · 包 `@omne-harness/runtime-context-contract`
- `ConsumerClass` · 包 `@omne-harness/runtime-context-contract`
- `ContextBlockDescriptor` · 包 `@omne-harness/runtime-context-contract`
- `ContextBlockKey` · 包 `@omne-harness/runtime-context-contract`
- `ContextBlocks` · 包 `@omne-harness/runtime-context-contract`
- `ContextReader` · 包 `@omne-harness/runtime-context-contract`
- `Eligibility` · 包 `@omne-harness/runtime-context-contract`
- `EligibilityId` · 包 `@omne-harness/runtime-context-contract`
- `EligibilityMaterial` · 包 `@omne-harness/runtime-context-contract`
- `IssueEligibilityResult` · 包 `@omne-harness/runtime-context-contract`
- `PrepareRegistrationResult` · 包 `@omne-harness/runtime-context-contract`
- `ProducerHandle` · 包 `@omne-harness/runtime-context-contract`
- `ProducerRegistration` · 包 `@omne-harness/runtime-context-contract`
- `ReaderEligibilityHandoff` · 包 `@omne-harness/runtime-context-contract`
- `ReaderEligibilityRequest` · 包 `@omne-harness/runtime-context-contract`
- `ReaderEligibilityResult` · 包 `@omne-harness/runtime-context-contract`
- `RegisterProducerResult` · 包 `@omne-harness/runtime-context-contract`
- `RegistrationChange` · 包 `@omne-harness/runtime-context-contract`
- `RegistrationRevision` · 包 `@omne-harness/runtime-context-contract`
- `RevokeEligibilityResult` · 包 `@omne-harness/runtime-context-contract`
- `RuntimeContextOperations` · 包 `@omne-harness/runtime-context-contract`
- `ScopeRef` · 包 `@omne-harness/runtime-context-contract`
- `ScopeText` · 包 `@omne-harness/runtime-context-contract`
- `StatefulBlockDescriptor` · 包 `@omne-harness/runtime-context-contract`
- `SuppliedBlockDescriptor` · 包 `@omne-harness/runtime-context-contract`
- `ViewRevision` · 包 `@omne-harness/runtime-context-contract`

## 入口 `./cordis` · `cordis.d.ts`

- `RuntimeContextChangedPayload` · `cordis.d.ts`
- `RuntimeContextIntercept` · `cordis.d.ts`
- `RuntimeContextReaderEligibilityService` · `cordis.d.ts`
- `RuntimeContextService` · `cordis.d.ts`
- `RuntimeContextTenantBlocksService` · `cordis.d.ts`
- `RuntimeContextTenantScopeService` · `cordis.d.ts`
- `RuntimeContextTrustService` · `cordis.d.ts`
- `TENANT_BLOCKS_EXAMPLE` · `cordis.d.ts`
- `TENANT_BLOCKS_POINT` · `cordis.d.ts`
- `runtimeContextKey` · `cordis.d.ts`
- `runtimeContextReaderEligibilityKey` · `cordis.d.ts`
- `runtimeContextScopeKey` · `cordis.d.ts`
- `runtimeContextTenantBlocksKey` · `cordis.d.ts`
- `runtimeContextTenantBlocksPlugin` · `cordis.d.ts`
- `runtimeContextTenantScopeKey` · `cordis.d.ts`
- `runtimeContextTrustKey` · `cordis.d.ts`

## 入口 `./testing` · `testing/index.d.ts`

- `ReaderEligibilityCase` · `testing/index.d.ts`
- `ReaderEligibilityFixture` · `testing/index.d.ts`
- `ReaderEligibilityScript` · `testing/index.d.ts`
- `createScriptedReaderEligibility` · `testing/index.d.ts`
- `readerEligibilityConformance` · `testing/index.d.ts`

## 声明文件 `cordis.d.ts`

```ts
import { type Context, type Plugin, Service } from '@deepseek-ai/cordis';
import type { StaticContribution, StaticRegistration, StaticScopeHolder, ConsumerClass, ContextBlockKey, ReaderEligibilityHandoff, RuntimeContextOperations, RuntimeContextTrust, ScopeRef, ViewRevision } from '@omne-harness/runtime-context-contract';
import { type Scope } from '@omne-harness/dynamis';
import { type DynamisService } from '@omne-harness/dynamis-cordis/cordis';
import type { TenantId } from '@omne-harness/legal-identity';
type Operation<P, O extends keyof RuntimeContextOperations<P>> = {
    args: Parameters<RuntimeContextOperations<P>[O]>;
    result: ReturnType<RuntimeContextOperations<P>[O]>;
};
declare const operations: RuntimeContextOperations;
type ProducerOperation<K extends ContextBlockKey> = {
    args: Parameters<typeof operations.registerProducer<K>>;
    result: ReturnType<typeof operations.registerProducer<K>>;
};
export type RuntimeContextIntercept = Readonly<{
    consumer: ConsumerClass;
}>;
export declare abstract class RuntimeContextTrustService<P = unknown> extends Service implements RuntimeContextTrust<P> {
    static readonly provide = "runtimeContextTrust";
    constructor(ctx: Context);
    abstract readonly authority: RuntimeContextTrust<P>['authority'];
    abstract readonly bindings: RuntimeContextTrust<P>['bindings'];
}
export declare const runtimeContextTrustKey = "runtimeContextTrust";
export declare abstract class RuntimeContextService<P = unknown> extends Service<RuntimeContextIntercept> implements RuntimeContextOperations<P> {
    static readonly provide = "runtimeContext";
    constructor(ctx: Context);
    abstract registerProducer<K extends ContextBlockKey>(...args: ProducerOperation<K>['args']): ProducerOperation<K>['result'];
    abstract prepareRegistration(...args: Operation<P, 'prepareRegistration'>['args']): Operation<P, 'prepareRegistration'>['result'];
    abstract issueEligibility(...args: Operation<P, 'issueEligibility'>['args']): Operation<P, 'issueEligibility'>['result'];
    abstract revokeEligibility(...args: Operation<P, 'revokeEligibility'>['args']): Operation<P, 'revokeEligibility'>['result'];
    abstract applyCommit(...args: Operation<P, 'applyCommit'>['args']): Operation<P, 'applyCommit'>['result'];
    abstract beginReplay(...args: Operation<P, 'beginReplay'>['args']): Operation<P, 'beginReplay'>['result'];
    abstract finishReplay(...args: Operation<P, 'finishReplay'>['args']): Operation<P, 'finishReplay'>['result'];
    abstract letGo(...args: Operation<P, 'letGo'>['args']): Operation<P, 'letGo'>['result'];
    abstract bind(...args: Operation<P, 'bind'>['args']): Operation<P, 'bind'>['result'];
}
export declare const runtimeContextKey = "runtimeContext";
export declare abstract class RuntimeContextReaderEligibilityService<P = unknown> extends Service implements ReaderEligibilityHandoff<P> {
    static readonly provide = "runtimeContextReaderEligibility";
    constructor(ctx: Context);
    abstract current(...args: Parameters<ReaderEligibilityHandoff<P>['current']>): ReturnType<ReaderEligibilityHandoff<P>['current']>;
}
export declare const runtimeContextReaderEligibilityKey = "runtimeContextReaderEligibility";
export declare const TENANT_BLOCKS_POINT = "runtime-context.tenant-blocks";
export declare const TENANT_BLOCKS_EXAMPLE: string;
export declare class RuntimeContextTenantBlocksService extends Service {
    static readonly provide = "runtimeContextTenantBlocks";
    protected readonly tree: DynamisService;
    private readonly scopeOf;
    constructor(ctx: Context, scopeOf: (tenant: TenantId) => Scope);
    register(contribution: StaticContribution): void;
    current(tenant: TenantId): StaticRegistration;
}
export declare const runtimeContextTenantBlocksKey = "runtimeContextTenantBlocks";
export declare const runtimeContextTenantBlocksPlugin: Plugin.Object;
export declare abstract class RuntimeContextTenantScopeService<P = unknown> extends Service implements StaticScopeHolder<P> {
    static readonly provide = "runtimeContextTenantScope";
    constructor(ctx: Context);
    abstract scopeOf(...args: Parameters<StaticScopeHolder<P>['scopeOf']>): ScopeRef;
    abstract ensure(...args: Parameters<StaticScopeHolder<P>['ensure']>): ReturnType<StaticScopeHolder<P>['ensure']>;
    abstract issue(...args: Parameters<StaticScopeHolder<P>['issue']>): ReturnType<StaticScopeHolder<P>['issue']>;
    abstract read(...args: Parameters<StaticScopeHolder<P>['read']>): ReturnType<StaticScopeHolder<P>['read']>;
}
export declare const runtimeContextTenantScopeKey = "runtimeContextTenantScope";
export declare const runtimeContextScopeKey: 'scope';
export type RuntimeContextChangedPayload = Readonly<{
    scope: ScopeRef;
    revision: ViewRevision;
}>;
declare module '@deepseek-ai/cordis' {
    interface Context {
        runtimeContext: RuntimeContextService<unknown>;
        runtimeContextTrust: RuntimeContextTrustService<unknown>;
        runtimeContextReaderEligibility: RuntimeContextReaderEligibilityService<unknown>;
        runtimeContextTenantBlocks: RuntimeContextTenantBlocksService;
        runtimeContextTenantScope: RuntimeContextTenantScopeService<unknown>;
        [runtimeContextScopeKey]?: ScopeRef;
    }
    interface Events {
        'runtime-context-cordis-contract/changed'(scope: ScopeRef, revision: ViewRevision): void;
    }
}
export {};
```

## 声明文件 `index.d.ts`

```ts
export type { ScopeRef, ScopeText, ContextBlockKey, ConsumerClass, ContextBlocks, ContextBlockDescriptor, SuppliedBlockDescriptor, StatefulBlockDescriptor, ViewRevision, RegistrationRevision, EligibilityId, ProducerRegistration, RegisterProducerResult, ProducerHandle, RegistrationChange, PrepareRegistrationResult, EligibilityMaterial, Eligibility, IssueEligibilityResult, RevokeEligibilityResult, CommitInput, ApplyCommitResult, BindResult, ContextReader, RuntimeContextOperations, ReaderEligibilityRequest, ReaderEligibilityResult, ReaderEligibilityHandoff, } from '@omne-harness/runtime-context-contract';
```

## 声明文件 `tenant-blocks.d.ts`

```ts
import { type ContextBlockKey, type NeedBinding, type StaticBlock, type StaticContribution, type StaticRegistration } from '@omne-harness/runtime-context-contract';
export type TenantBlockItem = Readonly<{
    kind: 'block';
    block: StaticBlock;
}> | Readonly<{
    kind: 'need';
    binding: NeedBinding;
}>;
export declare function placeOf(item: TenantBlockItem): Readonly<{
    key: ContextBlockKey;
    id: string;
    digest: string;
}>;
export declare function counts(entry: Readonly<{
    key: string;
    id: string;
    scope: readonly string[];
    item: unknown;
}>): boolean;
export declare function withJudgedBindings(registration: StaticRegistration, entries: readonly Readonly<{
    scope: readonly string[];
    item: TenantBlockItem;
}>[]): StaticRegistration;
export declare const itemsOf: (contribution: StaticContribution) => readonly TenantBlockItem[];
export declare function registrationOf(items: readonly TenantBlockItem[], conflicting: ReadonlySet<ContextBlockKey>): StaticRegistration;
export interface StaticRegistry {
    register(contribution: StaticContribution): () => void;
    current(): StaticRegistration;
}
export declare function createStaticRegistry(): StaticRegistry;
```

## 声明文件 `testing/index.d.ts`

```ts
import { type TenantId } from '@omne-harness/legal-identity';
import type { EligibilityId, ReaderEligibilityHandoff, ReaderEligibilityRequest, ReaderEligibilityResult, ScopeRef } from '@omne-harness/runtime-context-contract';
export type ReaderEligibilityScript<P> = Readonly<{
    scopes: readonly Readonly<{
        scope: ScopeRef;
        tenant: TenantId;
    }>[];
    answers: readonly Readonly<{
        request: ReaderEligibilityRequest<P>;
        result: ReaderEligibilityResult;
    }>[];
}>;
export declare function createScriptedReaderEligibility<P>(script: ReaderEligibilityScript<P>): ReaderEligibilityHandoff<P>;
export interface ReaderEligibilityFixture<P> {
    readonly handoff: ReaderEligibilityHandoff<P>;
    readonly held: Readonly<{
        request: ReaderEligibilityRequest<P>;
        eligibility: EligibilityId;
    }>;
    readonly otherTenant: TenantId;
}
export type ReaderEligibilityCase = Readonly<{
    name: string;
    clause: string;
    run(): Promise<void>;
}>;
export declare function readerEligibilityConformance<P>(fixture: ReaderEligibilityFixture<P>): readonly ReaderEligibilityCase[];
```
