# @omne-harness/model-cordis-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `ModelPublication` · `registration.d.ts`
- `ModelPublicationAuthority` · `registration.d.ts`
- `ModelRegistration` · `registration.d.ts`
- `ModelRegistrationFailure` · `registration.d.ts`
- `ModelRegistrationInput` · `registration.d.ts`

## 入口 `./cordis` · `cordis.d.ts`

- `ModelClockService` · `cordis.d.ts`
- `ModelCommandsService` · `cordis.d.ts`
- `ModelCredentialService` · `cordis.d.ts`
- `ModelDecisionPreparationService` · `cordis.d.ts`
- `ModelDiagnosticsService` · `cordis.d.ts`
- `ModelDispatchFactsService` · `cordis.d.ts`
- `ModelEmbeddingPreparationService` · `cordis.d.ts`
- `ModelGenerationPreparationService` · `cordis.d.ts`
- `ModelHostAuthorityService` · `cordis.d.ts`
- `ModelInstanceHostService` · `cordis.d.ts`
- `ModelInstancesService` · `instances.d.ts`
- `ModelLiveCallsService` · `cordis.d.ts`
- `ModelLiveHandshakeService` · `cordis.d.ts`
- `ModelLivePreparationService` · `cordis.d.ts`
- `ModelMediaSourceService` · `cordis.d.ts`
- `ModelPreferencesService` · `cordis.d.ts`
- `ModelPreparationResourcesService` · `cordis.d.ts`
- `ModelProductStoreService` · `cordis.d.ts`
- `ModelProfileMaintenanceService` · `cordis.d.ts`
- `ModelProfilesService` · `cordis.d.ts`
- `ModelPublication` · `registration.d.ts`
- `ModelPublicationAuthority` · `registration.d.ts`
- `ModelPublicationAuthorityService` · `cordis.d.ts`
- `ModelRegistration` · `registration.d.ts`
- `ModelRegistrationFailure` · `registration.d.ts`
- `ModelRegistrationInput` · `registration.d.ts`
- `ModelRequestPreparationService` · `cordis.d.ts`
- `ModelRerankPreparationService` · `cordis.d.ts`
- `ModelResultReceiverConflictError` · `receivers.d.ts`
- `ModelResultReceiverTable` · `receivers.d.ts`
- `ModelRetryPolicyService` · `cordis.d.ts`
- `ModelRuntimeService` · `cordis.d.ts`
- `ModelSendBoundaryService` · `cordis.d.ts`
- `ModelStreamObservationService` · `cordis.d.ts`
- `ModelStreamReferencesService` · `cordis.d.ts`
- `createModelResultReceiverTable` · `receivers.d.ts`
- `modelClockKey` · `cordis.d.ts`
- `modelCommandsKey` · `cordis.d.ts`
- `modelCredentialKey` · `cordis.d.ts`
- `modelDecisionPreparationKey` · `cordis.d.ts`
- `modelDiagnosticsKey` · `cordis.d.ts`
- `modelDispatchFactsKey` · `cordis.d.ts`
- `modelEmbeddingPreparationKey` · `cordis.d.ts`
- `modelGenerationPreparationKey` · `cordis.d.ts`
- `modelHostAuthorityKey` · `cordis.d.ts`
- `modelInstanceHostKey` · `cordis.d.ts`
- `modelInstancesKey` · `instances.d.ts`
- `modelLiveCallsKey` · `cordis.d.ts`
- `modelLiveHandshakeKey` · `cordis.d.ts`
- `modelLivePreparationKey` · `cordis.d.ts`
- `modelMediaSourceKey` · `cordis.d.ts`
- `modelPreferencesKey` · `cordis.d.ts`
- `modelPreparationResourcesKey` · `cordis.d.ts`
- `modelProductStoreKey` · `cordis.d.ts`
- `modelProfileMaintenanceKey` · `cordis.d.ts`
- `modelProfilesKey` · `cordis.d.ts`
- `modelProvidersPoint` · `cordis.d.ts`
- `modelPublicationAuthorityKey` · `cordis.d.ts`
- `modelRequestPreparationKey` · `cordis.d.ts`
- `modelRerankPreparationKey` · `cordis.d.ts`
- `modelRetryPolicyKey` · `cordis.d.ts`
- `modelRuntimeKey` · `cordis.d.ts`
- `modelSendBoundaryKey` · `cordis.d.ts`
- `modelStreamObservationKey` · `cordis.d.ts`
- `modelStreamReferencesKey` · `cordis.d.ts`

## 入口 `./testing` · `testing/index.d.ts`

- `ModelPreparationResourcesCase` · `testing/preparation-resources.d.ts`
- `ModelPreparationResourcesFixture` · `testing/preparation-resources.d.ts`
- `ModelPreparationResourcesSubject` · `testing/preparation-resources.d.ts`
- `ModelResultReceiverCase` · `testing/index.d.ts`
- `ModelResultReceiverFixture` · `testing/index.d.ts`
- `ModelResultReceiverHost` · `testing/index.d.ts`
- `ScriptedModelPreparationResources` · `testing/preparation-resources.d.ts`
- `ScriptedModelPreparationResourcesScript` · `testing/preparation-resources.d.ts`
- `ScriptedModelRuntimeHostOptions` · `testing/index.d.ts`
- `createModelPreparationResourcesPlugin` · `testing/preparation-resources.d.ts`
- `createScriptedModelPreparationResources` · `testing/preparation-resources.d.ts`
- `createScriptedModelRuntimeHost` · `testing/index.d.ts`
- `modelPreparationResourcesConformance` · `testing/preparation-resources.d.ts`
- `modelResultReceiverConformance` · `testing/index.d.ts`

## 声明文件 `cordis.d.ts`

```ts
import { Service, type Context as CordisContext } from '@deepseek-ai/cordis';
import type { TenantId } from '@omne-harness/legal-identity';
import type { ConsumerRef, ModelCallId, ModelDiagnostics, ModelDispatchFacts, ModelLiveCalls, ModelLiveHandshake, ModelPreparationResources, ModelResultReceiver, ModelRuntime, ModelStreamReferences, ModelStreamObservation, Revision } from '@omne-harness/model-contract';
import type { CredentialPort, ModelClock, ModelCommands, ModelDecisionPreparation, ModelEmbeddingPreparation, ModelRerankPreparation, ModelGenerationPreparation, ModelHostAuthority, ModelLivePreparation, ModelInstanceHost, ModelMediaSource, ModelProductStore, ModelPreferencesPort, ModelProfileMaintenance, ModelProfiles, ModelRequestPreparation, ModelRetryPolicy, ModelSendBoundary } from '@omne-harness/model-contract/provider';
import type { ModelInstancesService } from './instances.ts';
import { type ModelResultReceiverTable } from './receivers.ts';
import type { ModelPublicationAuthority } from './registration.ts';
export { ModelInstancesService, modelInstancesKey } from './instances.ts';
export { ModelResultReceiverConflictError, createModelResultReceiverTable } from './receivers.ts';
export type { ModelResultReceiverTable } from './receivers.ts';
export type { ModelPublication, ModelPublicationAuthority, ModelRegistration, ModelRegistrationFailure, ModelRegistrationInput, } from './registration.ts';
export declare abstract class ModelCredentialService<P = unknown> extends Service implements CredentialPort<P> {
    static readonly provide = "modelCredential";
    constructor(ctx: CordisContext);
    abstract readonly layerOf: CredentialPort<P>['layerOf'];
    readonly layersOf?: NonNullable<CredentialPort<P>['layersOf']>;
    abstract readonly resolve: CredentialPort<P>['resolve'];
}
export declare const modelCredentialKey = "modelCredential";
export declare abstract class ModelPreferencesService<P = unknown> extends Service implements ModelPreferencesPort<P> {
    static readonly provide = "modelPreferences";
    constructor(ctx: CordisContext);
    abstract readonly read: ModelPreferencesPort<P>['read'];
}
export declare const modelPreferencesKey = "modelPreferences";
export declare abstract class ModelMediaSourceService<P = unknown> extends Service implements ModelMediaSource<P> {
    static readonly provide = "modelMediaSource";
    constructor(ctx: CordisContext);
    abstract readonly open: ModelMediaSource<P>['open'];
}
export declare const modelMediaSourceKey = "modelMediaSource";
export declare abstract class ModelLiveHandshakeService extends Service implements ModelLiveHandshake {
    static readonly provide = "modelLiveHandshake";
    constructor(ctx: CordisContext);
    abstract readonly offer: ModelLiveHandshake['offer'];
    abstract readonly answer: ModelLiveHandshake['answer'];
    abstract readonly notOpened: ModelLiveHandshake['notOpened'];
    abstract readonly ended: ModelLiveHandshake['ended'];
}
export declare const modelLiveHandshakeKey = "modelLiveHandshake";
export declare abstract class ModelProductStoreService<P = unknown> extends Service implements ModelProductStore<P> {
    static readonly provide = "modelProductStore";
    constructor(ctx: CordisContext);
    abstract readonly store: ModelProductStore<P>['store'];
}
export declare const modelProductStoreKey = "modelProductStore";
export declare abstract class ModelStreamReferencesService<P> extends Service implements ModelStreamReferences<P> {
    static readonly provide = "modelStreamReferences";
    constructor(ctx: CordisContext);
    abstract readonly current: ModelStreamReferences<P>['current'];
}
export declare const modelStreamReferencesKey = "modelStreamReferences";
export declare abstract class ModelStreamObservationService<P> extends Service implements ModelStreamObservation<P> {
    static readonly provide = "modelStreamObservation";
    constructor(ctx: CordisContext);
    abstract readonly observe: ModelStreamObservation<P>['observe'];
}
export declare const modelStreamObservationKey = "modelStreamObservation";
export declare abstract class ModelRuntimeService<P> extends Service implements ModelRuntime<P> {
    static readonly provide = "modelRuntime";
    readonly registerResultReceiver: (owner: ConsumerRef['owner'], receiver: ModelResultReceiver<P>) => () => void;
    constructor(ctx: CordisContext, receivers?: ModelResultReceiverTable<P>);
    abstract readonly calls: ModelRuntime<P>['calls'];
    abstract readonly consumption: ModelRuntime<P>['consumption'];
    abstract readonly instances: ModelRuntime<P>['instances'];
    readonly warmth?: NonNullable<ModelRuntime<P>['warmth']>;
}
export declare const modelRuntimeKey = "modelRuntime";
export declare abstract class ModelCommandsService<P> extends Service implements ModelCommands<P> {
    static readonly provide = "modelCommands";
    constructor(ctx: CordisContext);
    abstract readonly admit: ModelCommands<P>['admit'];
    abstract readonly recall: ModelCommands<P>['recall'];
    abstract readonly scanPending: ModelCommands<P>['scanPending'];
    abstract readonly loadRecovery: ModelCommands<P>['loadRecovery'];
    abstract readonly loadControl: ModelCommands<P>['loadControl'];
    abstract readonly loadOrigin: ModelCommands<P>['loadOrigin'];
    abstract readonly loadRequest: ModelCommands<P>['loadRequest'];
    abstract readonly claim: ModelCommands<P>['claim'];
    abstract readonly prepareDispatch: ModelCommands<P>['prepareDispatch'];
    abstract readonly recordMaterialization: ModelCommands<P>['recordMaterialization'];
    abstract readonly recordSend: ModelCommands<P>['recordSend'];
    abstract readonly openReceiveWindow: ModelCommands<P>['openReceiveWindow'];
    abstract readonly preserve: ModelCommands<P>['preserve'];
    abstract readonly recordLateFact: ModelCommands<P>['recordLateFact'];
    abstract readonly prepareRetry: ModelCommands<P>['prepareRetry'];
    abstract readonly decideRetry: ModelCommands<P>['decideRetry'];
    abstract readonly settle: ModelCommands<P>['settle'];
    abstract readonly control: ModelCommands<P>['control'];
    abstract readonly recordPropagation: ModelCommands<P>['recordPropagation'];
    abstract readonly acquireRead: ModelCommands<P>['acquireRead'];
    abstract readonly nextRead: ModelCommands<P>['nextRead'];
    abstract readonly endRead: ModelCommands<P>['endRead'];
    abstract readonly handoff: ModelCommands<P>['handoff'];
    abstract readonly abandon: ModelCommands<P>['abandon'];
    abstract readonly confirmAccount: ModelCommands<P>['confirmAccount'];
    abstract readonly advanceCleanup: ModelCommands<P>['advanceCleanup'];
    abstract readonly keepWarm: ModelCommands<P>['keepWarm'];
    abstract readonly releaseWarmth: ModelCommands<P>['releaseWarmth'];
    abstract readonly endKeepAlive: ModelCommands<P>['endKeepAlive'];
    abstract readonly query: ModelCommands<P>['query'];
    abstract readonly dispatches: ModelCommands<P>['dispatches'];
}
export declare const modelCommandsKey = "modelCommands";
export declare abstract class ModelSendBoundaryService<P> extends Service implements ModelSendBoundary<P> {
    static readonly provide = "modelSendBoundary";
    constructor(ctx: CordisContext);
    abstract readonly send: ModelSendBoundary<P>['send'];
    readonly follow?: NonNullable<ModelSendBoundary<P>['follow']>;
    readonly cancelJob?: NonNullable<ModelSendBoundary<P>['cancelJob']>;
    readonly dropJob?: NonNullable<ModelSendBoundary<P>['dropJob']>;
    readonly letGo?: NonNullable<ModelSendBoundary<P>['letGo']>;
}
export declare const modelSendBoundaryKey = "modelSendBoundary";
export declare abstract class ModelInstanceHostService<P> extends Service implements ModelInstanceHost<P> {
    static readonly provide = "modelInstanceHost";
    constructor(ctx: CordisContext);
    abstract readonly schedule: ModelInstanceHost<P>['schedule'];
    readonly unschedule?: NonNullable<ModelInstanceHost<P>['unschedule']>;
    abstract readonly publish: ModelInstanceHost<P>['publish'];
    abstract readonly withdraw: ModelInstanceHost<P>['withdraw'];
    abstract readonly directory: ModelInstanceHost<P>['directory'];
}
export declare const modelInstanceHostKey = "modelInstanceHost";
export declare abstract class ModelPublicationAuthorityService<P> extends Service implements ModelPublicationAuthority<P> {
    static readonly provide = "modelPublicationAuthority";
    constructor(ctx: CordisContext);
    abstract readonly check: ModelPublicationAuthority<P>['check'];
}
export declare const modelPublicationAuthorityKey = "modelPublicationAuthority";
export declare abstract class ModelRetryPolicyService<P> extends Service implements ModelRetryPolicy<P> {
    static readonly provide = "modelRetryPolicy";
    constructor(ctx: CordisContext);
    abstract readonly decide: ModelRetryPolicy<P>['decide'];
    abstract readonly inspect: ModelRetryPolicy<P>['inspect'];
}
export declare const modelRetryPolicyKey = "modelRetryPolicy";
export declare abstract class ModelClockService extends Service implements ModelClock {
    static readonly provide = "modelClock";
    constructor(ctx: CordisContext);
    abstract readonly now: ModelClock['now'];
    abstract readonly waitUntil: ModelClock['waitUntil'];
}
export declare const modelClockKey = "modelClock";
export declare abstract class ModelProfilesService<P> extends Service implements ModelProfiles<P> {
    static readonly provide = "modelProfiles";
    constructor(ctx: CordisContext);
    abstract readonly list: ModelProfiles<P>['list'];
    abstract readonly resolve: ModelProfiles<P>['resolve'];
}
export declare const modelProfilesKey = "modelProfiles";
export declare abstract class ModelProfileMaintenanceService<P> extends Service implements ModelProfileMaintenance<P> {
    static readonly provide = "modelProfileMaintenance";
    constructor(ctx: CordisContext);
    abstract readonly change: ModelProfileMaintenance<P>['change'];
    abstract readonly inspect: ModelProfileMaintenance<P>['inspect'];
}
export declare const modelProfileMaintenanceKey = "modelProfileMaintenance";
export declare abstract class ModelRequestPreparationService<P> extends Service implements ModelRequestPreparation<P> {
    static readonly provide = "modelRequestPreparation";
    constructor(ctx: CordisContext);
    abstract readonly prepare: ModelRequestPreparation<P>['prepare'];
}
export declare const modelRequestPreparationKey = "modelRequestPreparation";
export declare abstract class ModelDecisionPreparationService<P> extends Service implements ModelDecisionPreparation<P> {
    static readonly provide = "modelDecisionPreparation";
    constructor(ctx: CordisContext);
    abstract readonly prepare: ModelDecisionPreparation<P>['prepare'];
}
export declare const modelDecisionPreparationKey = "modelDecisionPreparation";
export declare abstract class ModelEmbeddingPreparationService<P> extends Service implements ModelEmbeddingPreparation<P> {
    static readonly provide = "modelEmbeddingPreparation";
    constructor(ctx: CordisContext);
    abstract readonly prepare: ModelEmbeddingPreparation<P>['prepare'];
}
export declare const modelEmbeddingPreparationKey = "modelEmbeddingPreparation";
export declare abstract class ModelRerankPreparationService<P> extends Service implements ModelRerankPreparation<P> {
    static readonly provide = "modelRerankPreparation";
    constructor(ctx: CordisContext);
    abstract readonly prepare: ModelRerankPreparation<P>['prepare'];
}
export declare const modelRerankPreparationKey = "modelRerankPreparation";
export declare abstract class ModelLivePreparationService<P> extends Service implements ModelLivePreparation<P> {
    static readonly provide = "modelLivePreparation";
    constructor(ctx: CordisContext);
    abstract readonly prepare: ModelLivePreparation<P>['prepare'];
    abstract readonly measure: ModelLivePreparation<P>['measure'];
}
export declare const modelLivePreparationKey = "modelLivePreparation";
export declare abstract class ModelGenerationPreparationService<P> extends Service implements ModelGenerationPreparation<P> {
    static readonly provide = "modelGenerationPreparation";
    constructor(ctx: CordisContext);
    abstract readonly prepare: ModelGenerationPreparation<P>['prepare'];
}
export declare const modelGenerationPreparationKey = "modelGenerationPreparation";
export declare abstract class ModelLiveCallsService<P> extends Service implements ModelLiveCalls<P> {
    static readonly provide = "modelLiveCalls";
    constructor(ctx: CordisContext);
    abstract readonly command: ModelLiveCalls<P>['command'];
    abstract readonly end: ModelLiveCalls<P>['end'];
    abstract readonly media: ModelLiveCalls<P>['media'];
}
export declare const modelLiveCallsKey = "modelLiveCalls";
export declare abstract class ModelPreparationResourcesService<P> extends Service implements ModelPreparationResources<P> {
    static readonly provide = "modelPreparationResources";
    constructor(ctx: CordisContext);
    abstract acquire(...args: Parameters<ModelPreparationResources<P>['acquire']>): ReturnType<ModelPreparationResources<P>['acquire']>;
}
export declare const modelPreparationResourcesKey = "modelPreparationResources";
export declare abstract class ModelHostAuthorityService<P> extends Service implements ModelHostAuthority<P> {
    static readonly provide = "modelHostAuthority";
    constructor(ctx: CordisContext);
    abstract readonly resolve: ModelHostAuthority<P>['resolve'];
}
export declare const modelHostAuthorityKey = "modelHostAuthority";
export declare abstract class ModelDiagnosticsService<P> extends Service implements ModelDiagnostics<P> {
    static readonly provide = "modelDiagnostics";
    constructor(ctx: CordisContext);
    abstract readonly list: ModelDiagnostics<P>['list'];
}
export declare const modelDiagnosticsKey = "modelDiagnostics";
export declare abstract class ModelDispatchFactsService<P> extends Service implements ModelDispatchFacts<P> {
    static readonly provide = "modelDispatchFacts";
    constructor(ctx: CordisContext);
    abstract readonly list: ModelDispatchFacts<P>['list'];
}
export declare const modelDispatchFactsKey = "modelDispatchFacts";
declare module '@deepseek-ai/cordis' {
    interface Context {
        modelDiagnostics: ModelDiagnosticsService<unknown>;
        modelDispatchFacts: ModelDispatchFactsService<unknown>;
        modelRuntime: ModelRuntimeService<unknown>;
        modelCommands: ModelCommandsService<unknown>;
        modelSendBoundary: ModelSendBoundaryService<unknown>;
        modelInstanceHost: ModelInstanceHostService<unknown>;
        modelPublicationAuthority: ModelPublicationAuthorityService<unknown>;
        modelRetryPolicy: ModelRetryPolicyService<unknown>;
        modelClock: ModelClockService;
        modelProfiles: ModelProfilesService<unknown>;
        modelProfileMaintenance: ModelProfileMaintenanceService<unknown>;
        modelRequestPreparation: ModelRequestPreparationService<unknown>;
        modelDecisionPreparation?: ModelDecisionPreparationService<unknown>;
        modelEmbeddingPreparation?: ModelEmbeddingPreparationService<unknown>;
        modelRerankPreparation?: ModelRerankPreparationService<unknown>;
        modelLivePreparation?: ModelLivePreparationService<unknown>;
        modelGenerationPreparation?: ModelGenerationPreparationService<unknown>;
        modelLiveCalls?: ModelLiveCallsService<unknown>;
        modelPreparationResources: ModelPreparationResourcesService<unknown>;
        modelHostAuthority: ModelHostAuthorityService<unknown>;
        modelInstances: ModelInstancesService<unknown>;
        modelStreamReferences?: ModelStreamReferencesService<unknown>;
        modelStreamObservation?: ModelStreamObservationService<unknown>;
        modelCredential?: ModelCredentialService;
        modelMediaSource?: ModelMediaSourceService;
        modelLiveHandshake?: ModelLiveHandshakeService;
        modelProductStore?: ModelProductStoreService;
    }
    interface Events {
        'model-cordis-contract/call-changed'(tenant: TenantId, call: ModelCallId, revision: Revision): void;
    }
}
export declare const modelProvidersPoint: Readonly<{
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

## 声明文件 `index.d.ts`

```ts
export type { ModelPublication, ModelPublicationAuthority, ModelRegistration, ModelRegistrationFailure, ModelRegistrationInput, } from './registration.ts';
```

## 声明文件 `instances.d.ts`

```ts
import { Service, type Context as CordisContext } from '@deepseek-ai/cordis';
import type { ModelInstanceDirectory } from '@omne-harness/model-contract/provider';
import { type Outcome } from '@omne-harness/operation-result';
import type { ModelPublicationAuthority, ModelRegistration, ModelRegistrationFailure, ModelRegistrationInput } from './registration.ts';
export declare class ModelInstancesService<P> extends Service implements ModelInstanceDirectory<P> {
    static readonly provide = "modelInstances";
    readonly connect: ModelInstanceDirectory<P>['connect'];
    readonly register: (input: ModelRegistrationInput<P>) => Promise<Outcome<ModelRegistration, ModelRegistrationFailure>>;
    constructor(ctx: CordisContext, authority: ModelPublicationAuthority<P>);
}
export declare const modelInstancesKey = "modelInstances";
```

## 声明文件 `receivers.d.ts`

```ts
import type { Context as CordisContext } from '@deepseek-ai/cordis';
import type { ConsumerRef, ModelResultReceiver } from '@omne-harness/model-contract';
type Owner = ConsumerRef['owner'];
export declare class ModelResultReceiverConflictError extends Error {
    readonly owner: Owner;
    constructor(owner: Owner);
}
export interface ModelResultReceiverTable<P> {
    register(ctx: CordisContext, owner: Owner, receiver: ModelResultReceiver<P>): () => void;
    resolve(owner: Owner): ModelResultReceiver<P> | null;
}
export declare function createModelResultReceiverTable<P>(): ModelResultReceiverTable<P>;
export {};
```

## 声明文件 `registration.d.ts`

```ts
import type { DurableEvidence } from '@omne-harness/model-contract';
import type { ModelInstanceHost } from '@omne-harness/model-contract/provider';
import type { Outcome } from '@omne-harness/operation-result';
export type ModelRegistrationFailure = Readonly<{
    kind: 'denied' | 'stale-publication' | 'conflict';
}> | Readonly<{
    kind: 'invalid';
    reason: string;
}> | Readonly<{
    kind: 'unavailable';
    diagnostic: string;
}>;
export type ModelPublication = Extract<Awaited<ReturnType<ModelInstanceHost<never>['publish']>>, {
    ok: unknown;
}>['ok'];
export type ModelRegistrationInput<P> = Readonly<{
    publication: Parameters<ModelInstanceHost<P>['publish']>;
    authority: DurableEvidence;
}>;
export type ModelRegistration = Readonly<{
    receipt: ModelPublication;
    release(): Promise<Readonly<{
        removed: boolean;
    }>>;
}>;
export interface ModelPublicationAuthority<P> {
    check(input: ModelRegistrationInput<P>): Outcome<void, ModelRegistrationFailure>;
}
```

## 声明文件 `testing/index.d.ts`

```ts
import { Context } from '@deepseek-ai/cordis';
import type { ModelResultReceiver } from '@omne-harness/model-contract';
import { type ModelResultReceiverTable } from '../receivers.ts';
export interface ModelResultReceiverHost<P> {
    readonly context: Context;
    resolve(owner: string): ModelResultReceiver<P> | null;
    dispose(): Promise<void>;
}
export type ScriptedModelRuntimeHostOptions<P> = Readonly<{
    table?: ModelResultReceiverTable<P>;
}>;
export declare function createScriptedModelRuntimeHost<P = unknown>(options?: ScriptedModelRuntimeHostOptions<P>): Promise<ModelResultReceiverHost<P>>;
export interface ModelResultReceiverFixture {
    create(): Promise<ModelResultReceiverHost<unknown>>;
}
export type ModelResultReceiverCase = Readonly<{
    name: string;
    clause: string;
    run(): Promise<void>;
}>;
export declare function modelResultReceiverConformance(fixture: ModelResultReceiverFixture): readonly ModelResultReceiverCase[];
export { createModelPreparationResourcesPlugin, createScriptedModelPreparationResources, modelPreparationResourcesConformance, } from './preparation-resources.ts';
export type { ModelPreparationResourcesCase, ModelPreparationResourcesFixture, ModelPreparationResourcesSubject, ScriptedModelPreparationResources, ScriptedModelPreparationResourcesScript, } from './preparation-resources.ts';
```

## 声明文件 `testing/preparation-resources.d.ts`

```ts
import type { Context } from '@deepseek-ai/cordis';
import type { ModelFailure, ModelInputMeter, ModelPreparationLease, ModelPreparationResources, ModelRequestRules } from '@omne-harness/model-contract';
type Acquire<P> = ModelPreparationResources<P>['acquire'];
type Released = Awaited<ReturnType<ModelPreparationLease['release']>>;
type PlanInput = Parameters<ModelRequestRules['plan']>[0];
export type ScriptedModelPreparationResourcesScript = Readonly<{
    meter: ModelInputMeter;
    plan?: (input: PlanInput) => ReturnType<ModelRequestRules['plan']>;
    acquire?: () => ModelFailure | null;
    release?: () => Released;
}>;
export interface ScriptedModelPreparationResources<P> extends ModelPreparationResources<P> {
    readonly durability: 'none';
    outstanding(): number;
}
export declare function createScriptedModelPreparationResources<P = unknown>(script: ScriptedModelPreparationResourcesScript): ScriptedModelPreparationResources<P>;
export declare function createModelPreparationResourcesPlugin<P = unknown>(source: ModelPreparationResources<P>): Readonly<{
    name: string;
    apply(ctx: Context): void;
}>;
export interface ModelPreparationResourcesSubject {
    readonly context: Context;
    readonly input: Parameters<Acquire<unknown>>[0];
    dispose(): Promise<void>;
}
export interface ModelPreparationResourcesFixture {
    create(): Promise<ModelPreparationResourcesSubject>;
    createWithFailingRelease(): Promise<ModelPreparationResourcesSubject>;
}
export type ModelPreparationResourcesCase = Readonly<{
    name: string;
    clause: string;
    run(): Promise<void>;
}>;
export declare function modelPreparationResourcesConformance(fixture: ModelPreparationResourcesFixture): readonly ModelPreparationResourcesCase[];
export {};
```
