# @omne-harness/execution-environment-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `Access` · 包 `@omne-harness/legal-identity`
- `AcquireInput` · `environment.d.ts`
- `Acquired` · `lease.d.ts`
- `AcquisitionInspection` · `lease.d.ts`
- `AcquisitionListing` · `environment.d.ts`
- `AcquisitionQuery` · `lease.d.ts`
- `AcquisitionRef` · `identity.d.ts`
- `AcquisitionSettlement` · `environment.d.ts`
- `AcquisitionState` · `lease.d.ts`
- `AllocationCleanup` · `lease.d.ts`
- `AllocationFailed` · `lease.d.ts`
- `AttachedTerminal` · `facilities/terminal.d.ts`
- `BetweenSegments` · `facilities/command.d.ts`
- `BindingKind` · `binding.d.ts`
- `CommandFacility` · `facilities/command.d.ts`
- `CommandOutcome` · `facilities/command.d.ts`
- `CommandRetention` · `facilities/command.d.ts`
- `CommandRetentionOperation` · `facilities/command.d.ts`
- `ConfinementReport` · `facilities/command.d.ts`
- `Containment` · `facilities/command.d.ts`
- `ContentCheckedChanges` · `facilities/files.d.ts`
- `DecodeIssue` = `Issue` · `decode.d.ts`
- `DeniedAct` · `facilities/command.d.ts`
- `Destination` · `destination.d.ts`
- `DestinationKey` · `destination.d.ts`
- `EnvironmentAction` · `environment.d.ts`
- `EnvironmentAdoption` · `lease.d.ts`
- `EnvironmentAuthority` · `environment.d.ts`
- `EnvironmentBinding` · `binding.d.ts`
- `EnvironmentContinuity` · `binding.d.ts`
- `EnvironmentDescription` · `environment.d.ts`
- `EnvironmentFacilities` · `facility.d.ts`
- `EnvironmentLease` · `lease.d.ts`
- `EnvironmentNeedDeclaration` · `need-declaration.d.ts`
- `EnvironmentNeedProjection` · `need-schema-ref.d.ts`
- `EnvironmentProvider` · `environment.d.ts`
- `EnvironmentRequirement` · `requirement.d.ts`
- `ExcludedRoot` · `files-scope.d.ts`
- `ExecutionEnvironment` · `environment.d.ts`
- `ExecutionHostFactsValue` · `blocks.d.ts`
- `ExecutionPlacementEntry` · `blocks.d.ts`
- `ExecutionPlacementValue` · `blocks.d.ts`
- `ExpectedContent` · `facilities/files.d.ts`
- `FacilityDescriptor` · `facility.d.ts`
- `FacilityGuard` · `ports.d.ts`
- `FacilityKey` · `facility.d.ts`
- `FacilityOperation` · `facility.d.ts`
- `FacilityReason` · `facility.d.ts`
- `FacilityRequest` · `facility.d.ts`
- `FacilityResult` · `facility.d.ts`
- `FacilitySet` · `lease.d.ts`
- `FileBatchCondition` · `facilities/files.d.ts`
- `FileBatchEntry` · `facilities/files.d.ts`
- `FileBatchOutcome` · `facilities/files.d.ts`
- `FileBatchRecognition` · `facilities/files.d.ts`
- `FileBatchRef` · `facilities/files.d.ts`
- `FileContent` · `facilities/files.d.ts`
- `FileContentConflict` · `facilities/files.d.ts`
- `FileDigest` · `facilities/files.d.ts`
- `FileEffect` · `files-scope.d.ts`
- `FileEntry` · `facilities/files.d.ts`
- `FileIdentity` · `facilities/files.d.ts`
- `FileInformation` · `facilities/files.d.ts`
- `FileKeptRef` · `facilities/files.d.ts`
- `FileRequest` · `facilities/files.d.ts`
- `FileRoots` · `files-scope.d.ts`
- `FileSearchEnd` · `facilities/file-search.d.ts`
- `FileSearchHit` · `facilities/file-search.d.ts`
- `FileSearchPattern` · `facilities/file-search.d.ts`
- `FileSearchPosition` · `facilities/file-search.d.ts`
- `FileSearchRejection` · `facilities/file-search.d.ts`
- `FileSearchRequest` · `facilities/file-search.d.ts`
- `FileSetAside` · `facilities/files.d.ts`
- `FileSetAsideAt` · `facilities/files.d.ts`
- `FileSetAsideFull` · `facilities/files.d.ts`
- `FileSetAsideRoom` · `facilities/files.d.ts`
- `FileSkipReason` · `facilities/file-search.d.ts`
- `FileSkips` · `facilities/file-search.d.ts`
- `FileSystemFacility` · `facilities/files.d.ts`
- `FileTarget` · `facilities/files.d.ts`
- `FileUnsettled` · `facilities/files.d.ts`
- `FileVersion` · `facilities/files.d.ts`
- `FileWriteResult` · `facilities/files.d.ts`
- `FilesScope` · `files-scope.d.ts`
- `GuestCallEnded` · `facilities/guest-modules.d.ts`
- `GuestCallOptions` · `facilities/guest-modules.d.ts`
- `GuestData` · `facilities/guest-modules.d.ts`
- `GuestFunction` · `facilities/guest-modules.d.ts`
- `GuestHandle` · `facilities/guest-modules.d.ts`
- `GuestLimits` · `facilities/guest-modules.d.ts`
- `GuestLoaded` · `facilities/guest-modules.d.ts`
- `GuestModules` · `facilities/guest-modules.d.ts`
- `GuestOutcome` · `facilities/guest-modules.d.ts`
- `GuestReadiness` · `facilities/guest-modules.d.ts`
- `GuestUnit` · `facilities/guest-modules.d.ts`
- `GuestValue` · `facilities/guest-modules.d.ts`
- `HandleGeneration` · `facilities/files.d.ts`
- `HostBridge` · `facilities/guest-modules.d.ts`
- `HostDate` · `blocks.d.ts`
- `HostDevice` · `device.d.ts`
- `HostPrerequisite` · `device.d.ts`
- `InstanceIdentity` · `lease.d.ts`
- `IsolationClaim` · `requirement.d.ts`
- `IsolationClaims` · `requirement.d.ts`
- `KeptFile` · `facilities/files.d.ts`
- `LeaseInvalidation` · `lease.d.ts`
- `LeaseRelease` · `lease.d.ts`
- `LookupUnknown` · `lease.d.ts`
- `ManagedResource` · `ports.d.ts`
- `ObjectToken` · `facilities/files.d.ts`
- `OpenedDestination` · `lease.d.ts`
- `OperationName` · `operation-schemas.d.ts`
- `OperationSchema` · `operation-schemas.d.ts`
- `OriginRef` · `identity.d.ts`
- `OriginalAcquisition` · `lease.d.ts`
- `OriginalInspection` · `lease.d.ts`
- `OutputChunk` · `facilities/command.d.ts`
- `OutputCount` · `facilities/command.d.ts`
- `OutputPolicy` · `facilities/command.d.ts`
- `OutputSummary` · `facilities/command.d.ts`
- `OwnedRecovery` · `environment.d.ts`
- `PathStyle` · `files-scope.d.ts`
- `Pending` · `lease.d.ts`
- `Placement` · `lease.d.ts`
- `PlacementInput` · `environment.d.ts`
- `PlatformFacts` · `environment.d.ts`
- `ProcessHandle` · `facilities/command.d.ts`
- `ProgramAnswer` · `facilities/program.d.ts`
- `ProgramCall` · `facilities/program.d.ts`
- `ProgramDeterminism` · `facilities/program.d.ts`
- `ProgramFacility` · `facilities/program.d.ts`
- `ProgramLimitName` · `facilities/program.d.ts`
- `ProgramLimits` · `facilities/program.d.ts`
- `ProgramOutcome` · `facilities/program.d.ts`
- `ProgramRun` · `facilities/program.d.ts`
- `ProgramRunRequest` · `facilities/program.d.ts`
- `ProviderAcquireInput` · `environment.d.ts`
- `ProviderAcquisition` · `environment.d.ts`
- `ProviderAcquisitionStatus` · `environment.d.ts`
- `ProviderCapabilities` · `judge.d.ts`
- `ProviderFacts` · `environment.d.ts`
- `ProviderIdentity` · `lease.d.ts`
- `ProviderMatch` · `judge.d.ts`
- `ProviderQuota` · `environment.d.ts`
- `ProviderRegistrations` · `environment.d.ts`
- `QuotaAnswer` · `environment.d.ts`
- `ReachAnswer` · `ports.d.ts`
- `ReachOpen` · `ports.d.ts`
- `ReachQuestion` · `ports.d.ts`
- `RecoveryAccess` · `ports.d.ts`
- `RecoveryAuthority` · `ports.d.ts`
- `RecoveryInspection` · `lease.d.ts`
- `RecoveryListing` · `environment.d.ts`
- `RegistryInvalidationReason` · `lease.d.ts`
- `RejectReason` · `lease.d.ts`
- `Rejected` · `lease.d.ts`
- `RequirementRefusal` · `judge.d.ts`
- `ResidueReport` · `facilities/command.d.ts`
- `ResidueStopReason` · `facilities/command.d.ts`
- `ResourceLedger` · `ports.d.ts`
- `ResourceRecovery` · `environment.d.ts`
- `ResourcesRecovery` · `environment.d.ts`
- `RetainedOutput` · `facilities/command.d.ts`
- `RetainedOutputFrom` · `facilities/command.d.ts`
- `RetainedProcessInformation` · `facilities/command.d.ts`
- `RetainedProcessLedger` · `ports.d.ts`
- `RetainedProcessRef` · `facilities/command.d.ts`
- `RetainedStreamTail` · `facilities/command.d.ts`
- `RetainedTerminalLedger` · `ports.d.ts`
- `Retirement` · `environment.d.ts`
- `ScopeStanding` · `scope-standing.d.ts`
- `ScopeTerminalRetention` · `ports.d.ts`
- `ScopedFileOperation` · `files-scope.d.ts`
- `ScreenFacility` · `facilities/screen.d.ts`
- `ScreenFrame` · `facilities/screen.d.ts`
- `ScreenId` · `facilities/screen.d.ts`
- `ScreenInfo` · `facilities/screen.d.ts`
- `ScreenPoint` · `facilities/screen.d.ts`
- `ScreenRegion` · `facilities/screen.d.ts`
- `ScreenSize` · `facilities/screen.d.ts`
- `TerminalFacility` · `facilities/terminal.d.ts`
- `TerminalInformation` · `facilities/terminal.d.ts`
- `TerminalRef` · `facilities/terminal.d.ts`
- `TerminalRetention` · `facilities/terminal.d.ts`
- `TerminalRetentionOperation` · `facilities/terminal.d.ts`
- `TextOfFile` · `facilities/text-of-file.d.ts`
- `TextOfFileAnswer` · `facilities/text-of-file.d.ts`
- `UnknownAcquisition` · `lease.d.ts`
- `UnsupportedRecovery` · `environment.d.ts`
- `WindowsPathRefusal` · `files-scope.d.ts`
- `acquireParamsSchema` · `operation-schemas.d.ts`
- `acquireResultSchema` · `operation-schemas.d.ts`
- `acquisitionRef` · `identity.d.ts`
- `bindingKinds` · `binding.d.ts`
- `bindingScope` · `binding.d.ts`
- `commandFacility` · `facilities/command.d.ts`
- `createRecoveryAccess` · `ports.d.ts`
- `describeFacility` · `facility.d.ts`
- `describeParamsSchema` · `operation-schemas.d.ts`
- `describeResultSchema` · `operation-schemas.d.ts`
- `destinationAt` · `destination.d.ts`
- `destinationOf` · `destination.d.ts`
- `environmentNeedAdoption` · `need-declaration.d.ts`
- `environmentNeedSchema` · `need-declaration.d.ts`
- `environmentNeedSchemaRef` · `need-schema-ref.d.ts`
- `excludedBelow` · `scope-standing.d.ts`
- `excludedRoots` · `scope-standing.d.ts`
- `executionHostFactsBlock` · `blocks.d.ts`
- `executionPlacementBlock` · `blocks.d.ts`
- `fileEffects` · `files-scope.d.ts`
- `filesFacility` · `facilities/files.d.ts`
- `filesScopeKey` · `scope-standing.d.ts`
- `imagePointOnScreen` · `facilities/screen.d.ts`
- `inspectAcquisitionParamsSchema` · `operation-schemas.d.ts`
- `inspectAcquisitionResultSchema` · `operation-schemas.d.ts`
- `inspectRecoveryAcquisitionParamsSchema` · `operation-schemas.d.ts`
- `inspectRecoveryAcquisitionResultSchema` · `operation-schemas.d.ts`
- `isProgramEntry` · `facilities/program.d.ts`
- `isProgramFailureName` · `facilities/program.d.ts`
- `judgeRequirement` · `judge.d.ts`
- `managedResourceSchema` · `operation-schemas.d.ts`
- `matchProviders` · `judge.d.ts`
- `nameGlob` · `facilities/file-search.d.ts`
- `observeRetainedParamsSchema` · `operation-schemas.d.ts`
- `observeRetainedResultSchema` · `operation-schemas.d.ts`
- `operationSchemas` · `operation-schemas.d.ts`
- `originRef` · `identity.d.ts`
- `originalAcquisitionSchema` · `operation-schemas.d.ts`
- `programFacility` · `facilities/program.d.ts`
- `providerFactsSchema` · `operation-schemas.d.ts`
- `recoverOwnedParamsSchema` · `operation-schemas.d.ts`
- `recoverOwnedResultSchema` · `operation-schemas.d.ts`
- `recoverResourcesParamsSchema` · `operation-schemas.d.ts`
- `recoverResourcesResultSchema` · `operation-schemas.d.ts`
- `registerFacilityParamsSchema` · `operation-schemas.d.ts`
- `registerProviderParamsSchema` · `operation-schemas.d.ts`
- `releaseScopeParamsSchema` · `operation-schemas.d.ts`
- `releaseScopeResultSchema` · `operation-schemas.d.ts`
- `resolvePlacementParamsSchema` · `operation-schemas.d.ts`
- `resolvePlacementResultSchema` · `operation-schemas.d.ts`
- `scopeRootOf` · `scope-standing.d.ts`
- `scopeRoots` · `scope-standing.d.ts`
- `scopeStanding` · `scope-standing.d.ts`
- `screenFacility` · `facilities/screen.d.ts`
- `screenPointOnDesktop` · `facilities/screen.d.ts`
- `segmentsBelow` · `files-scope.d.ts`
- `takesWhole` · `files-scope.d.ts`
- `terminalFacility` · `facilities/terminal.d.ts`
- `windowsPathSegments` · `files-scope.d.ts`
- `withinScope` · `scope-standing.d.ts`

## 入口 `./testing` · `testing/index.d.ts`

- `CaseVerdict` · `testing/case.d.ts`
- `CommandRetentionAcquisition` · `testing/command-retention-conformance.d.ts`
- `CommandRetentionBody` · `testing/command-retention-conformance.d.ts`
- `CommandRetentionOptions` · `testing/command-retention-conformance.d.ts`
- `CommandRetentionSubject` · `testing/command-retention-conformance.d.ts`
- `CommandScript` · `testing/scripted-command.d.ts`
- `ConformanceCase` · `testing/case.d.ts`
- `ContentChangesOptions` · `testing/content-changes-conformance.d.ts`
- `ContentChangesSubject` · `testing/content-changes-conformance.d.ts`
- `EnvironmentAuthorityScript` · `testing/doubles.d.ts`
- `EnvironmentConformanceOptions` · `testing/environment-conformance.d.ts`
- `EnvironmentConformancePorts` · `testing/environment-conformance.d.ts`
- `EnvironmentConformanceSubject` · `testing/environment-conformance.d.ts`
- `GuestModulesConformanceOptions` · `testing/guest-modules-conformance.d.ts`
- `GuestModulesSubject` · `testing/guest-modules-conformance.d.ts`
- `MemoryFileSystem` · `testing/memory-files.d.ts`
- `MemoryFileSystemOptions` · `testing/memory-files.d.ts`
- `MemoryResourceLedger` · `testing/doubles.d.ts`
- `NotApplicable` · `testing/case.d.ts`
- `ProgramConformanceOptions` · `testing/program-conformance.d.ts`
- `ProgramConformanceSubject` · `testing/program-conformance.d.ts`
- `ProviderConformanceOptions` · `testing/provider-conformance.d.ts`
- `ProviderConformanceSubject` · `testing/provider-conformance.d.ts`
- `ProviderScript` · `testing/doubles.d.ts`
- `ScreenConformanceOptions` · `testing/screen-conformance.d.ts`
- `ScreenConformanceSubject` · `testing/screen-conformance.d.ts`
- `ScreenScript` · `testing/scripted-screen.d.ts`
- `ScriptedCommandAnswer` · `testing/scripted-command.d.ts`
- `ScriptedCommandFacility` · `testing/scripted-command.d.ts`
- `ScriptedCommandOptions` · `testing/scripted-command.d.ts`
- `ScriptedEnvironmentAuthority` · `testing/doubles.d.ts`
- `ScriptedEnvironmentProvider` · `testing/doubles.d.ts`
- `ScriptedFacilityGuard` · `testing/doubles.d.ts`
- `ScriptedRecoveryAuthority` · `testing/doubles.d.ts`
- `ScriptedRetentionStore` · `testing/scripted-command.d.ts`
- `ScriptedScopeBindings` · `testing/doubles.d.ts`
- `ScriptedScreenFacility` · `testing/scripted-screen.d.ts`
- `ScriptedTerminalAnswer` · `testing/scripted-terminal.d.ts`
- `ScriptedTerminalFacility` · `testing/scripted-terminal.d.ts`
- `TerminalConformanceAcquisition` · `testing/terminal-conformance.d.ts`
- `TerminalConformanceOptions` · `testing/terminal-conformance.d.ts`
- `TerminalConformanceSubject` · `testing/terminal-conformance.d.ts`
- `TerminalScript` · `testing/scripted-terminal.d.ts`
- `commandRetentionConformance` · `testing/command-retention-conformance.d.ts`
- `contentChangesConformance` · `testing/content-changes-conformance.d.ts`
- `createMemoryFileSystem` · `testing/memory-files.d.ts`
- `createMemoryResourceLedger` · `testing/doubles.d.ts`
- `createScriptedCommandFacility` · `testing/scripted-command.d.ts`
- `createScriptedEnvironmentAuthority` · `testing/doubles.d.ts`
- `createScriptedEnvironmentProvider` · `testing/doubles.d.ts`
- `createScriptedFacilityGuard` · `testing/doubles.d.ts`
- `createScriptedRecoveryAuthority` · `testing/doubles.d.ts`
- `createScriptedRetentionStore` · `testing/scripted-command.d.ts`
- `createScriptedScopeBindings` · `testing/doubles.d.ts`
- `createScriptedScreenFacility` · `testing/scripted-screen.d.ts`
- `createScriptedTerminalFacility` · `testing/scripted-terminal.d.ts`
- `environmentProviderConformance` · `testing/provider-conformance.d.ts`
- `executionEnvironmentConformance` · `testing/environment-conformance.d.ts`
- `guestModulesConformance` · `testing/guest-modules-conformance.d.ts`
- `guestModulesConformanceNames` · `testing/guest-modules-conformance.d.ts`
- `programConformanceNames` · `testing/program-conformance.d.ts`
- `programFacilityConformance` · `testing/program-conformance.d.ts`
- `runConformanceCase` · `testing/case.d.ts`
- `screenFacilityConformance` · `testing/screen-conformance.d.ts`
- `scriptedScreenPng` · `testing/scripted-screen.d.ts`
- `terminalFacilityConformance` · `testing/terminal-conformance.d.ts`

## 声明文件 `binding.d.ts`

```ts
import type { TenantId } from '@omne-harness/legal-identity';
import type { ScopeRef } from '@omne-harness/runtime-context-contract';
import type { OriginRef } from './identity.ts';
export type EnvironmentBinding = {
    readonly kind: 'host_machine';
} | {
    readonly kind: 'stateless_sandbox';
    readonly scope: ScopeRef;
    readonly origin: OriginRef;
} | {
    readonly kind: 'session_sandbox';
    readonly scope: ScopeRef;
} | {
    readonly kind: 'tenant_sandbox';
    readonly tenant: TenantId;
};
export type BindingKind = EnvironmentBinding['kind'];
export type EnvironmentContinuity = {
    readonly kind: 'not_guaranteed';
} | {
    readonly kind: 'continuous';
    readonly data: string;
    readonly revision: string;
} | {
    readonly kind: 'lost';
    readonly previous: string;
};
export declare const bindingKinds: readonly BindingKind[];
export declare function bindingScope(binding: EnvironmentBinding): ScopeRef | undefined;
```

## 声明文件 `blocks.d.ts`

```ts
import type { SuppliedBlockDescriptor } from '@omne-harness/runtime-context-contract';
import type { EnvironmentBinding, EnvironmentContinuity } from './binding.ts';
import { type Decoder } from './decode.ts';
import type { ProviderFacts } from './environment.ts';
import type { FacilityKey } from './facility.ts';
import type { OriginRef } from './identity.ts';
import type { InstanceIdentity } from './lease.ts';
export type ExecutionPlacementEntry = Readonly<{
    origin: OriginRef;
    binding: EnvironmentBinding;
    instance: InstanceIdentity;
    continuity: EnvironmentContinuity;
    facilities: readonly FacilityKey[];
    observedAt: number;
}>;
export type ExecutionPlacementValue = readonly ExecutionPlacementEntry[];
export type HostDate = string & {
    readonly __hostDate: unique symbol;
};
export type ExecutionHostFactsValue = Readonly<{
    date: HostDate;
    providers: readonly ProviderFacts[];
}>;
declare module '@omne-harness/runtime-context-contract' {
    interface ContextBlocks {
        'execution.placement': ExecutionPlacementValue;
        'execution.host-facts': ExecutionHostFactsValue;
    }
}
export declare const decodeInstance: Decoder<InstanceIdentity>;
export declare const decodeFacts: Decoder<ProviderFacts>;
export declare const executionPlacementBlock: SuppliedBlockDescriptor<'execution.placement', ExecutionPlacementValue>;
export declare const executionHostFactsBlock: SuppliedBlockDescriptor<'execution.host-facts', ExecutionHostFactsValue>;
```

## 声明文件 `decode.d.ts`

```ts
import { type JsonValue } from '@omne-harness/json-text';
import { type TenantId } from '@omne-harness/legal-identity';
import type { ScopeRef } from '@omne-harness/runtime-context-contract';
import type { StandardTyped } from '@omne-harness/schema-provider';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { type BindingKind, type EnvironmentBinding, type EnvironmentContinuity } from './binding.ts';
import type { FacilityKey } from './facility.ts';
import type { Access, AcquisitionRef, OriginRef } from './identity.ts';
import type { EnvironmentRequirement, IsolationClaim } from './requirement.ts';
export type Path = readonly (string | number)[];
export type Issue = Readonly<{
    message: string;
    path: Path;
}>;
export type Decoded<T> = {
    readonly ok: true;
    readonly value: T;
} | {
    readonly ok: false;
    readonly issues: readonly Issue[];
};
export type Decoder<T> = (value: unknown, path: Path) => Decoded<T>;
export declare function accept<T>(value: T): Decoded<T>;
export declare function refuse(path: Path, message: string): Decoded<never>;
export declare function isRecord(value: unknown): value is Readonly<Record<string, unknown>>;
export declare function exactKeys(record: Readonly<Record<string, unknown>>, path: Path, required: readonly string[], optional?: readonly string[]): Decoded<true>;
export declare function decodeArray<T>(element: Decoder<T>): Decoder<readonly T[]>;
export declare function decodeString(value: unknown, path: Path): Decoded<string>;
export declare function decodeNumber(value: unknown, path: Path): Decoded<number>;
export declare const decodeFacilityKey: Decoder<FacilityKey>;
export declare const decodeIsolationClaim: Decoder<IsolationClaim>;
export declare const decodeBindingKind: Decoder<BindingKind>;
export declare const decodeOrigin: Decoder<OriginRef>;
export declare const decodeAcquisition: Decoder<AcquisitionRef>;
export declare function decodeNonEmpty(value: unknown, path: Path): Decoded<string>;
export declare function decodeLiteral<const L extends string>(literals: readonly L[]): Decoder<L>;
export declare function hasFunctions(record: Readonly<Record<string, unknown>>, path: Path, names: readonly string[]): Decoded<true>;
export declare const decodeJsonValue: Decoder<JsonValue>;
export declare const decodeScope: Decoder<ScopeRef>;
export declare const decodeTenant: Decoder<TenantId>;
export declare const decodeAccess: Decoder<Access<unknown>>;
export declare const decodeBinding: Decoder<EnvironmentBinding>;
export declare const decodeContinuity: Decoder<EnvironmentContinuity>;
export declare const decodeRequirement: Decoder<EnvironmentRequirement>;
export declare function standardSchema<T>(decode: Decoder<T>): StandardSchemaV1<unknown, T> & StandardTyped<T>;
```

## 声明文件 `destination.d.ts`

```ts
export type DestinationKey = string & {
    readonly __destination: unique symbol;
};
export type Destination = Readonly<{
    host: string;
    port: number;
    key: DestinationKey;
}>;
export declare function destinationAt(host: string, port: number): Destination | undefined;
export declare function destinationOf(text: string): Destination | undefined;
```

## 声明文件 `device.d.ts`

```ts
import type { TenantId } from '@omne-harness/legal-identity';
import type { EnvironmentFacilities, FacilityDescriptor, FacilityKey } from './facility.ts';
import type { AcquisitionSettlement, ProviderFacts } from './environment.ts';
export type HostPrerequisite = ProviderFacts['prerequisites'];
export type HostDevice = Readonly<{
    key: FacilityKey;
    descriptor: FacilityDescriptor<FacilityKey>;
    facility(tenant: TenantId, scope: string): EnvironmentFacilities[FacilityKey];
    release(tenant: TenantId, scope: string): Promise<AcquisitionSettlement | undefined>;
    readonly heldByScope?: true;
    prerequisites(): Promise<HostPrerequisite>;
}>;
```

## 声明文件 `environment.d.ts`

```ts
import type { JsonValue } from '@omne-harness/json-text';
import type { FilesScope } from './files-scope.ts';
import type { TenantId } from '@omne-harness/legal-identity';
import type { AuthorityDecision, ScopeRef } from '@omne-harness/runtime-context-contract';
import type { BindingKind, EnvironmentBinding, EnvironmentContinuity } from './binding.ts';
import type { FacilityDescriptor, FacilityKey } from './facility.ts';
import type { RetainedProcessInformation } from './facilities/command.ts';
import type { Access, AcquisitionRef, OriginRef } from './identity.ts';
import type { AcquisitionInspection, AcquisitionQuery, AcquisitionState, Acquired, AllocationFailed, EnvironmentLease, InstanceIdentity, LookupUnknown, OpenedDestination, OriginalAcquisition, Pending, Placement, ProviderIdentity, RecoveryInspection, Rejected, UnknownAcquisition } from './lease.ts';
import type { FacilityGuard, ManagedResource, ReachAnswer, ReachQuestion, RecoveryAccess, ResourceLedger, ScopeTerminalRetention } from './ports.ts';
import type { EnvironmentRequirement, IsolationClaim } from './requirement.ts';
export type PlatformFacts = Readonly<{
    os: string;
    release: string;
}>;
export type ProviderFacts = Readonly<{
    provider: string;
    generation: string;
    version: string;
    platform: PlatformFacts;
    facilities: readonly FacilityKey[];
    isolation: readonly IsolationClaim[];
    prerequisites: 'satisfied' | 'unsatisfied' | 'unknown';
}>;
export type ProviderAcquireInput = Readonly<{
    acquisition: AcquisitionRef;
    origin: OriginRef;
    scope: ScopeRef;
    placement: Placement;
    tenant: TenantId;
    ledger: ResourceLedger;
    retention?: ScopeTerminalRetention & {
        readonly released: AbortSignal;
    };
    opened?: readonly OpenedDestination[];
    reach?(question: ReachQuestion): Promise<ReachAnswer>;
}>;
export type ProviderAcquisition = Readonly<{
    kind: 'acquired';
    lease: EnvironmentLease;
    evidence: JsonValue;
}> | Rejected | Readonly<{
    kind: 'unknown';
    acquisition: AcquisitionRef;
}>;
export type RecoveryListing = Readonly<{
    kind: 'listed';
    resources: readonly ManagedResource[];
}> | Readonly<{
    kind: 'unavailable';
}>;
export type ResourceRecovery = Readonly<{
    status: 'confirmedStopped' | 'pending' | 'unsupported';
    evidence: JsonValue | null;
}>;
export type Retirement = Readonly<{
    kind: 'drained';
}> | Readonly<{
    kind: 'pending';
    resources: readonly ManagedResource[];
}>;
export type ProviderQuota = Readonly<{
    unit: 'unsettled-acquisition';
    perTenant: number;
    global: number | null;
}>;
export type QuotaAnswer = Readonly<{
    kind: 'declared';
    quota: ProviderQuota;
}> | Readonly<{
    kind: 'unavailable';
}> | Readonly<{
    kind: 'unknown';
}>;
export type ProviderAcquisitionStatus = Readonly<{
    kind: 'acquired';
    lease: EnvironmentLease;
    evidence: JsonValue;
}> | Readonly<{
    kind: 'pending';
    phase: 'acquiring' | 'provisional' | 'releasing';
    resources: readonly ManagedResource[];
}> | Readonly<{
    kind: 'notAllocated';
}> | Readonly<{
    kind: 'settled';
}> | Readonly<{
    kind: 'unrecorded';
}> | Readonly<{
    kind: 'conflict';
}> | Readonly<{
    kind: 'unavailable';
}> | Readonly<{
    kind: 'unknown';
}>;
export type AcquisitionListing = Readonly<{
    kind: 'listed';
    acquisitions: readonly OriginalAcquisition[];
}> | Readonly<{
    kind: 'unavailable';
}> | Readonly<{
    kind: 'unknown';
}>;
export type AcquisitionSettlement = Readonly<{
    kind: 'settled';
}> | Readonly<{
    kind: 'notAllocated';
}> | Readonly<{
    kind: 'pending';
    resources: readonly ManagedResource[];
}> | Readonly<{
    kind: 'unsupported';
}> | Readonly<{
    kind: 'conflict';
}> | Readonly<{
    kind: 'unavailable';
}> | Readonly<{
    kind: 'unknown';
}>;
export interface EnvironmentProvider {
    readonly name: string;
    readonly generation: string;
    readonly version: string;
    readonly quotaDomain: string;
    readonly bindingKinds: readonly BindingKind[];
    readonly continuity: EnvironmentContinuity;
    readonly facilities: readonly FacilityKey[];
    readonly isolation: readonly IsolationClaim[];
    describe(): Promise<ProviderFacts>;
    quota(tenant: TenantId): Promise<QuotaAnswer>;
    acquire(input: ProviderAcquireInput): Promise<ProviderAcquisition>;
    inspectAcquisition(original: OriginalAcquisition): Promise<ProviderAcquisitionStatus>;
    listAcquisitions(scope: ScopeRef): Promise<AcquisitionListing>;
    settleAcquisition(original: OriginalAcquisition): Promise<AcquisitionSettlement>;
    listRecoveryResources?(scope: ScopeRef): Promise<RecoveryListing>;
    recover?(resource: ManagedResource): Promise<ResourceRecovery>;
    releaseScopeHoldings?(scope: ScopeRef, tenant: TenantId): Promise<'released' | 'unavailable'>;
    retainedProcesses?(scope: ScopeRef, tenant: TenantId): Promise<readonly RetainedProcessInformation[] | 'unavailable'>;
    retire(): Promise<Retirement>;
}
export type EnvironmentDescription = Readonly<{
    acquisition: AcquisitionRef;
    origin: OriginRef;
    binding: EnvironmentBinding;
    provider: ProviderIdentity;
    instance: InstanceIdentity;
    continuity: EnvironmentContinuity;
    facilities: readonly FacilityKey[];
    state: AcquisitionState['kind'];
}>;
export type UnsupportedRecovery = Readonly<{
    kind: 'provider';
    provider: ProviderIdentity;
}> | Readonly<{
    kind: 'resource';
    resource: ManagedResource;
}>;
export type ResourcesRecovery = Readonly<{
    kind: 'recovered';
    scope: ScopeRef;
    stopped: readonly ManagedResource[];
    pending: readonly ManagedResource[];
    unsupported: readonly ManagedResource[];
}>;
export type OwnedRecovery = Readonly<{
    kind: 'recovered';
    scope: ScopeRef;
    stopped: readonly ManagedResource[];
    pending: readonly ManagedResource[];
    unsupported: readonly UnsupportedRecovery[];
    unavailable: readonly ProviderIdentity[];
    settledAcquisitions: readonly Readonly<{
        original: OriginalAcquisition;
        outcome: 'settled' | 'notAllocated';
    }>[];
    pendingAcquisitions: readonly Readonly<{
        original: OriginalAcquisition;
        reason: 'pending' | 'unknown';
        resources: readonly ManagedResource[];
    }>[];
    unsupportedAcquisitions: readonly OriginalAcquisition[];
}>;
export type PlacementInput = Readonly<{
    scope: ScopeRef;
    requirement: EnvironmentRequirement;
    filesScope?: FilesScope;
}>;
export type AcquireInput<P> = Readonly<{
    acquisition: AcquisitionRef;
    origin: OriginRef;
    scope: ScopeRef;
    placement: Placement;
    ledger: ResourceLedger;
    guard: FacilityGuard<P>;
    retention?: ScopeTerminalRetention;
    opened?: readonly OpenedDestination[];
}>;
export type EnvironmentAction = Readonly<{
    kind: 'resolve';
    scope: ScopeRef;
}> | Readonly<{
    kind: 'acquire';
    original: OriginalAcquisition;
}> | Readonly<{
    kind: 'inspect';
    tenant: TenantId;
    acquisition: AcquisitionRef;
}> | Readonly<{
    kind: 'inspect-original';
    original: OriginalAcquisition;
}> | Readonly<{
    kind: 'describe';
    scope: ScopeRef;
}> | Readonly<{
    kind: 'observe-retained';
    scope: ScopeRef;
}>;
export interface EnvironmentAuthority<P> {
    authorize(access: Access<P>, action: EnvironmentAction): Promise<AuthorityDecision<P>>;
}
export interface ExecutionEnvironment<P> {
    resolvePlacement(access: Access<P>, input: PlacementInput): Promise<Placement | Rejected | LookupUnknown>;
    acquire(access: Access<P>, input: AcquireInput<P>): Promise<Acquired | Pending | Rejected | AllocationFailed | UnknownAcquisition>;
    inspectAcquisition(access: Access<P>, query: AcquisitionQuery): Promise<AcquisitionInspection>;
    inspectRecoveryAcquisition(access: RecoveryAccess, original: OriginalAcquisition): Promise<RecoveryInspection>;
    describe(access: Access<P>, scope: ScopeRef): Promise<readonly EnvironmentDescription[] | Rejected | LookupUnknown>;
    observeRetained(access: Access<P>, scope: ScopeRef): Promise<readonly RetainedProcessInformation[] | Rejected | LookupUnknown>;
    recoverOwned(scope: ScopeRef, access: RecoveryAccess, known?: readonly OriginalAcquisition[]): Promise<OwnedRecovery | Rejected | LookupUnknown>;
    releaseScope(scope: ScopeRef, access: RecoveryAccess, known?: readonly OriginalAcquisition[]): Promise<OwnedRecovery | Rejected | LookupUnknown>;
    recoverResources(scope: ScopeRef, access: RecoveryAccess, resources: readonly ManagedResource[]): Promise<ResourcesRecovery | Rejected | LookupUnknown>;
}
export interface ProviderRegistrations {
    registerFacility<K extends FacilityKey>(descriptor: FacilityDescriptor<K>): () => Promise<void>;
    registerProvider(provider: EnvironmentProvider): () => Promise<void>;
}
```

## 声明文件 `facilities/command.d.ts`

```ts
import { type FacilityDescriptor, type FacilityRequest, type FacilityResult } from '../facility.ts';
import type { DestinationKey } from '../destination.ts';
import type { OriginRef } from '../identity.ts';
export type OutputChunk = {
    readonly stream: 'stdout' | 'stderr' | 'terminal';
    readonly data: Uint8Array;
    readonly observedOffset: number;
};
export type OutputPolicy = {
    readonly maxBufferedBytes: number;
    readonly maxChunkBytes: number;
    readonly overflow: 'discard';
};
export type OutputCount = {
    readonly observedBytes: number;
    readonly discardedBytes: number;
};
export type BetweenSegments = {
    readonly data: Uint8Array;
    readonly count: OutputCount;
};
export type OutputSummary = {
    readonly mode: 'separate';
    readonly stdout: OutputCount;
    readonly stderr: OutputCount;
} | {
    readonly mode: 'terminal';
    readonly terminal: OutputCount;
    readonly between?: BetweenSegments;
};
export type RetainedProcessRef = {
    readonly id: string;
    readonly generation: string;
};
export type ResidueStopReason = 'policy' | 'unbound' | 'closed' | 'capacity' | 'uncontained';
export type ResidueReport = {
    readonly kind: 'none';
} | {
    readonly kind: 'retained';
    readonly process: RetainedProcessRef;
    readonly processes: number | 'unknown';
} | {
    readonly kind: 'stopping';
    readonly reason: ResidueStopReason;
} | {
    readonly kind: 'unknown';
};
export type ConfinementReport = Readonly<{
    reached: readonly Readonly<{
        to: DestinationKey;
        times: number;
        sentBytes: number;
        receivedBytes: number;
    }>[];
    unreached: readonly Readonly<{
        to: DestinationKey;
        times: number;
        why: string;
    }>[];
    refused: readonly Readonly<{
        to: DestinationKey;
        times: number;
        why: string;
        next?: string;
    }>[];
    local: readonly number[];
    denied: Readonly<{
        kind: 'seen';
        what: readonly DeniedAct[];
    }> | Readonly<{
        kind: 'not-observed';
    }>;
    missing: readonly string[];
    more?: true;
}>;
export type DeniedAct = Readonly<{
    doing: 'read' | 'write' | 'socket';
    path: string;
    secret?: true;
    next?: string;
}> | Readonly<{
    doing: 'connect';
    to: string;
}> | Readonly<{
    doing: 'service';
    name: string;
}>;
export type CommandOutcome = {
    readonly kind: 'completed';
    readonly observedCwd?: string;
    readonly exit: {
        readonly kind: 'code';
        readonly code: number;
    } | {
        readonly kind: 'signal';
        readonly signal: string;
    } | {
        readonly kind: 'unknown';
    };
    readonly durationMs: number;
    readonly output: OutputSummary;
    readonly residue?: ResidueReport;
    readonly confinement?: ConfinementReport;
} | {
    readonly kind: 'failed';
    readonly reason: 'unavailable' | 'effectUnknown';
    readonly observedDurationMs: number;
    readonly output: OutputSummary;
    readonly confinement?: ConfinementReport;
};
export interface ProcessHandle {
    readonly process: {
        readonly id: string;
        readonly generation: string;
    };
    readonly outputMode: 'separate' | 'terminal';
    readonly output: AsyncIterable<OutputChunk>;
    readonly outputPolicy: OutputPolicy;
    readonly result: Promise<CommandOutcome>;
    stop(mode: 'graceful' | 'forced'): Promise<'confirmed' | 'unconfirmed'>;
}
export type RetainedProcessInformation = {
    readonly process: RetainedProcessRef;
    readonly origin: OriginRef;
    readonly handedOverAtMs: number;
    readonly state: 'running' | 'stopping';
    readonly processes: number | 'unknown';
};
export type RetainedOutputFrom = Readonly<Partial<Record<OutputChunk['stream'], number>>>;
export type RetainedStreamTail = {
    readonly stream: OutputChunk['stream'];
    readonly savedFrom: number;
    readonly start: number;
    readonly end: number;
    readonly discardedBytes: number;
    readonly data: Uint8Array;
    readonly text: {
        readonly encoding: 'utf-8';
        readonly value: string;
        readonly start: number;
        readonly replaced: boolean;
    };
};
export type RetainedOutput = {
    readonly kind: 'tail';
    readonly version: number;
    readonly streams: readonly RetainedStreamTail[];
} | {
    readonly kind: 'none';
} | {
    readonly kind: 'unsupported';
};
export interface CommandRetention<P> {
    list(request: FacilityRequest<P>): Promise<FacilityResult<readonly RetainedProcessInformation[]>>;
    stop?(request: FacilityRequest<P> & {
        readonly process: RetainedProcessRef;
        readonly mode: 'graceful' | 'forced';
    }): Promise<FacilityResult<{
        readonly status: 'confirmed' | 'unconfirmed';
    }>>;
    output?(request: FacilityRequest<P> & {
        readonly process: RetainedProcessRef;
        readonly from?: RetainedOutputFrom;
    }): Promise<FacilityResult<RetainedOutput>>;
}
export type CommandRetentionOperation = keyof CommandRetention<unknown>;
export type Containment = 'sealed' | 'none';
export interface CommandFacility<P> {
    readonly retention?: CommandRetention<P>;
    readonly containment?: Containment;
    start(request: FacilityRequest<P> & {
        readonly executable: string;
        readonly args: readonly string[];
        readonly cwd: string;
        readonly env: Readonly<Record<string, string>>;
        readonly stdin?: Uint8Array;
        readonly outputMode: 'separate' | 'terminal';
        readonly geometry?: {
            readonly columns: number;
            readonly rows: number;
        };
    }): Promise<FacilityResult<ProcessHandle>>;
}
declare module '../facility.ts' {
    interface EnvironmentFacilities {
        command: CommandFacility<unknown>;
    }
}
export declare const commandFacility: FacilityDescriptor<'command'>;
```

## 声明文件 `facilities/file-search.d.ts`

```ts
import type { FileInformation, FileRequest, ObjectToken } from './files.ts';
export type FileSkipReason = 'binary' | 'excluded' | 'ignored' | 'link' | 'longLine' | 'nameNotUtf8' | 'notReadThisTime' | 'otherVolume' | 'outsideScope' | 'rulesUnread' | 'shared' | 'tooLarge' | 'unreadable' | 'unreadableInside';
export type FileSkips = {
    readonly why: FileSkipReason;
    readonly count: number;
    readonly first: readonly string[];
};
export type FileSearchPattern = {
    readonly by: 'name';
    readonly glob: string;
} | {
    readonly by: 'part';
    readonly part: string;
} | {
    readonly by: 'text';
    readonly text: string;
} | {
    readonly by: 'regex';
    readonly regex: string;
};
export declare function nameGlob(partOrGlob: string): string;
export type FileSearchPosition = {
    readonly path: string;
    readonly line?: number;
};
export type FileSearchRequest<P> = FileRequest<P> & {
    readonly pattern: FileSearchPattern;
    readonly ignoreCase?: boolean;
    readonly recursive: boolean;
    readonly excludeDirectories?: readonly string[];
    readonly ignoreFiles?: readonly string[];
    readonly ignoreAbove?: readonly {
        readonly start: string;
        readonly text: string;
    }[];
    readonly plainOnly?: true;
    readonly after?: FileSearchPosition;
    readonly limit?: number;
};
export type FileSearchHit = {
    readonly path: string;
    readonly object: ObjectToken;
    readonly type: FileInformation['type'];
    readonly line?: {
        readonly number: number;
        readonly excerpt: string;
        readonly readOut?: true;
    };
};
export type FileSearchEnd = {
    readonly kind: 'complete';
} | {
    readonly kind: 'more';
    readonly after: FileSearchPosition;
    readonly stopped: 'hits' | 'entries' | 'time';
};
export type FileSearchRejection = {
    readonly kind: 'rejected';
    readonly requestId: string;
    readonly reason: 'invalidInput';
    readonly pattern: 'invalid' | 'tooLarge';
};
```

## 声明文件 `facilities/files.d.ts`

```ts
import { type FacilityDescriptor, type FacilityRequest, type FacilityResult } from '../facility.ts';
import type { FileSkips, FileSearchRequest, FileSearchHit, FileSearchEnd, FileSearchRejection } from './file-search.ts';
export type ObjectToken = {
    readonly token: string;
};
export type HandleGeneration = {
    readonly object: ObjectToken;
    readonly generation: string;
};
export type FileVersion = string;
export type FileRequest<P> = FacilityRequest<P> & {
    readonly observeDirectory?: true;
    readonly path: string;
    readonly named: ObjectToken | null;
};
export type FileIdentity = {
    readonly object: ObjectToken;
    readonly handle: HandleGeneration;
    readonly version: FileVersion;
};
export type FileDigest = `sha256:${string}`;
export type FileContent = {
    readonly digest: FileDigest;
    readonly executable: boolean;
};
export type ExpectedContent = Pick<FileContent, 'digest'> & Partial<Pick<FileContent, 'executable'>>;
export type FileContentConflict = {
    readonly kind: 'rejected';
    readonly requestId: string;
    readonly reason: 'conflict';
    readonly present: FileContent | null;
    readonly kept?: FileKeptRef;
};
export type FileKeptRef = {
    readonly id: string;
};
export type FileSetAside = {
    readonly kept?: FileKeptRef;
    readonly leftover?: FileKeptRef;
};
export type FileSetAsideRoom = {
    readonly full: 'setAside';
    readonly freesAtMs: number;
} | {
    readonly full: 'tooLargeToSetAside';
    readonly mostBytes: number;
};
export type FileSetAsideFull = {
    readonly kind: 'rejected';
    readonly requestId: string;
    readonly reason: 'capacity';
} & FileSetAsideRoom;
export type FileUnsettled = {
    readonly kind: 'unknown';
    readonly requestId: string;
} & FileSetAside;
export type KeptFile = {
    readonly path: string;
    readonly keptAtMs: number;
    readonly digest: FileDigest;
    readonly sizeBytes: number;
};
export type ContentCheckedChanges = {
    readonly kind: 'offered';
    readonly by: 'exchange' | 'link';
} | {
    readonly kind: 'absent';
    readonly why: 'fileSystem' | 'nowhereToKeep' | 'platform';
};
export type FileWriteResult = FileIdentity & {
    readonly writeEffect?: 'created' | 'in-place' | 'replaced';
} & FileSetAside;
export type FileInformation = FileIdentity & {
    readonly type: 'file' | 'directory' | 'symlink';
    readonly sizeBytes: number;
    readonly modifiedMs: number;
};
export type FileEntry = FileInformation & {
    readonly name?: string;
};
export type FileTarget = {
    readonly path: string;
    readonly named: ObjectToken | null;
};
export type FileBatchCondition = {
    readonly expectedVersion: FileVersion | null;
} | {
    readonly expected: ExpectedContent;
};
export type FileBatchEntry = FileTarget & {
    readonly bytes: Uint8Array;
} & FileBatchCondition;
export type FileBatchRef = {
    readonly id: string;
    readonly generation: string;
};
export type FileSetAsideAt = {
    readonly path: string;
    readonly kept: FileKeptRef;
};
export type FileBatchOutcome = {
    readonly batch: FileBatchRef;
    readonly published: readonly string[];
    readonly kept?: readonly FileSetAsideAt[];
    readonly leftover?: readonly FileSetAsideAt[];
} & ({
    readonly kind: 'committed';
} | {
    readonly kind: 'unknown';
    readonly reason: 'effectUnknown' | 'conflict' | 'closed' | 'unavailable';
});
export type FileBatchRecognition = {
    readonly batch: FileBatchRef;
    readonly state: 'complete' | 'partial' | 'interrupted' | 'conflict' | 'pending';
    readonly published: readonly string[];
    readonly matchingPrepared: readonly string[];
    readonly conflicting: readonly string[];
};
export interface FileSystemFacility<P> {
    read(request: FileRequest<P> & {
        readonly offsetBytes?: number;
        readonly limitBytes?: number;
    }): Promise<FacilityResult<FileIdentity & {
        readonly bytes: Uint8Array;
        readonly nextOffsetBytes: number;
        readonly eof: boolean;
    }>>;
    stat(request: FileRequest<P> & {
        readonly contentChecked?: true;
    }): Promise<FacilityResult<FileInformation & {
        readonly contentChecked?: ContentCheckedChanges;
    }>>;
    write(request: FileRequest<P> & {
        readonly bytes: Uint8Array;
        readonly mode: 'create' | 'replace';
        readonly expectedVersion?: FileVersion;
        readonly expected?: ExpectedContent | 'absent';
        readonly executable?: boolean;
    }): Promise<FacilityResult<FileWriteResult> | FileContentConflict | FileSetAsideFull | FileUnsettled>;
    close(request: FileRequest<P> & {
        readonly handle: HandleGeneration;
    }): Promise<FacilityResult<{
        readonly handle: HandleGeneration;
    }>>;
    list(request: FileRequest<P> & {
        readonly after?: string;
        readonly limit?: number;
    }): Promise<FacilityResult<{
        readonly directory: FileIdentity;
        readonly entries: readonly FileEntry[];
        readonly skipped: readonly FileSkips[];
        readonly next?: string;
    }>>;
    search(request: FileSearchRequest<P>): Promise<FacilityResult<{
        readonly root: FileIdentity;
        readonly hits: readonly FileSearchHit[];
        readonly skipped: readonly FileSkips[];
        readonly end: FileSearchEnd;
    }> | FileSearchRejection>;
    mkdir(request: FileRequest<P> & {
        readonly parents: boolean;
    }): Promise<FacilityResult<FileIdentity>>;
    remove(request: FileRequest<P> & {
        readonly recursive: boolean;
        readonly expectedVersion?: FileVersion;
        readonly expected?: ExpectedContent;
    }): Promise<FacilityResult<{
        readonly removed: ObjectToken;
    } & FileSetAside> | FileContentConflict | FileSetAsideFull | FileUnsettled>;
    listKept(request: FacilityRequest<P> & {
        readonly path: string;
        readonly sinceMs: number;
    }): Promise<FacilityResult<{
        readonly kept: readonly (FileKeptRef & KeptFile)[];
    }>>;
    readKept(request: FacilityRequest<P> & {
        readonly kept: FileKeptRef;
        readonly offsetBytes?: number;
        readonly limitBytes?: number;
    }): Promise<FacilityResult<KeptFile & {
        readonly bytes: Uint8Array;
        readonly nextOffsetBytes: number;
        readonly eof: boolean;
    }>>;
    move(request: FileRequest<P> & {
        readonly target: FileTarget;
        readonly replace: boolean;
        readonly expectedVersion?: FileVersion;
    }): Promise<FacilityResult<{
        readonly source: ObjectToken;
        readonly target: FileIdentity;
    }>>;
    copy(request: FileRequest<P> & {
        readonly target: FileTarget;
        readonly replace: boolean;
        readonly expectedVersion?: FileVersion;
    }): Promise<FacilityResult<{
        readonly source: ObjectToken;
        readonly target: FileIdentity;
    }> | FileSetAsideFull>;
    commitBatch(request: FacilityRequest<P> & {
        readonly observeDirectory?: true;
        readonly entries: readonly FileBatchEntry[];
    }): Promise<FacilityResult<FileBatchOutcome> | FileSetAsideFull>;
    recoverBatch(request: FacilityRequest<P> & {
        readonly batch: FileBatchRef;
    }): Promise<FacilityResult<FileBatchRecognition>>;
}
declare module '../facility.ts' {
    interface EnvironmentFacilities {
        files: FileSystemFacility<unknown>;
    }
}
export declare const filesFacility: FacilityDescriptor<'files'>;
```

## 声明文件 `facilities/guest-modules.d.ts`

```ts
export type GuestUnit = Readonly<{
    key: string;
    files: ReadonlyMap<string, Uint8Array>;
    entry: string;
}>;
export declare class GuestFunction {
    readonly unit: string;
    readonly ref: number;
    constructor(unit: string, ref: number);
}
export declare class GuestCallEnded extends Error {
    readonly ended: 'timed-out' | 'terminated';
    constructor(ended: 'timed-out' | 'terminated', message: string);
}
export type GuestValue = null | boolean | number | string | GuestFunction | Uint8Array | readonly GuestValue[] | Readonly<{
    [key: string]: GuestValue;
}>;
export type GuestData = null | boolean | number | string | readonly GuestData[] | Readonly<{
    [key: string]: GuestData;
}>;
export type GuestHandle = Readonly<{
    tenant: string;
    unit: string;
}>;
export type GuestOutcome = Readonly<{
    kind: 'answered';
    value: GuestValue;
}> | Readonly<{
    kind: 'threw';
    name: string;
    message: string;
}> | Readonly<{
    kind: 'timed-out';
}> | Readonly<{
    kind: 'terminated';
}> | Readonly<{
    kind: 'closed';
}> | Readonly<{
    kind: 'unavailable';
    reason: string;
}>;
export type GuestLoaded = Readonly<{
    kind: 'loaded';
    handle: GuestHandle;
    exports: Readonly<Record<string, GuestValue>>;
}> | Readonly<{
    kind: 'refused';
    reason: string;
}> | Readonly<{
    kind: 'unavailable';
    reason: string;
}>;
export type HostBridge = (port: string, method: string, input: GuestData) => Promise<GuestData>;
export type GuestCallOptions = Readonly<{
    deadlineMs: number;
    host: HostBridge;
    ports?: Readonly<{
        argument: number;
        field: string;
    }>;
}>;
export type GuestLimits = Readonly<{
    loadMs: number;
    memoryBytes: number;
    stackBytes: number;
    bridgeCalls: number;
    bridgeBytes: number;
    interruptGraceMs: number;
    idleMs: number;
}>;
export type GuestReadiness = Readonly<{
    kind: 'ready';
}> | Readonly<{
    kind: 'unqualified';
    reason: string;
}>;
export interface GuestModules {
    describe(): GuestReadiness;
    load(tenant: string, unit: GuestUnit): Promise<GuestLoaded>;
    call(handle: GuestHandle, fn: GuestFunction, args: readonly GuestValue[], options: GuestCallOptions): Promise<GuestOutcome>;
    unload(handle: GuestHandle): Promise<void>;
}
```

## 声明文件 `facilities/program.d.ts`

```ts
import type { JsonValue } from '@omne-harness/json-text';
import { type FacilityDescriptor, type FacilityRequest, type FacilityResult } from '../facility.ts';
export type ProgramLimits = Readonly<{
    computeMs: number;
    memoryBytes: number;
    outputBytes: number;
    calls: number;
}>;
export type ProgramLimitName = 'compute-time' | 'memory' | 'output' | 'calls';
export type ProgramCall = Readonly<{
    ordinal: number;
    entry: string;
    argument: JsonValue;
}>;
export type ProgramAnswer = Readonly<{
    kind: 'value';
    value: JsonValue;
}> | Readonly<{
    kind: 'failure';
    name: string;
    message: string;
    properties: readonly Readonly<{
        key: string;
        value: JsonValue;
    }>[];
}>;
export type ProgramOutcome = Readonly<{
    kind: 'returned';
    value?: JsonValue;
    console: string;
}> | Readonly<{
    kind: 'threw';
    name: string;
    message: string;
    line: number | null;
    console: string;
}> | Readonly<{
    kind: 'syntax';
    message: string;
    line: number | null;
}> | Readonly<{
    kind: 'exceeded';
    limit: ProgramLimitName;
    console: string;
}> | Readonly<{
    kind: 'aborted';
    console: string;
}> | Readonly<{
    kind: 'invalid-output';
    path: string;
    console: string;
}>;
export type ProgramRun = Readonly<{
    outcome: Promise<ProgramOutcome>;
    answer(ordinal: number, answer: ProgramAnswer, at?: number): 'delivered' | 'not-waiting';
    abort(): void;
}>;
export type ProgramDeterminism = Readonly<{
    startedAt: number;
    seed: number;
}>;
export type ProgramRunRequest<P> = FacilityRequest<P> & Readonly<{
    source: string;
    input: JsonValue;
    entries: readonly string[];
    failures: readonly string[];
    limits: ProgramLimits;
    deterministic?: ProgramDeterminism;
    onCall(call: ProgramCall): void;
    onIdle(issued: number): void;
    onLine?(line: string): void;
}>;
export interface ProgramFacility<P> {
    run(request: ProgramRunRequest<P>): Promise<FacilityResult<ProgramRun>>;
}
declare module '../facility.ts' {
    interface EnvironmentFacilities {
        program: ProgramFacility<unknown>;
    }
}
export declare const programFacility: FacilityDescriptor<'program'>;
export declare function isProgramEntry(name: string): boolean;
export declare function isProgramFailureName(name: string): boolean;
```

## 声明文件 `facilities/screen.d.ts`

```ts
import { type FacilityDescriptor, type FacilityRequest, type FacilityResult } from '../facility.ts';
export type ScreenId = string;
export type ScreenPoint = {
    readonly x: number;
    readonly y: number;
};
export type ScreenSize = {
    readonly width: number;
    readonly height: number;
};
export type ScreenRegion = ScreenPoint & ScreenSize;
export type ScreenInfo = {
    readonly id: ScreenId;
    readonly name: string;
    readonly primary: boolean;
    readonly pixels: ScreenSize;
    readonly scale: number;
    readonly origin: ScreenPoint;
};
export type ScreenFrame = {
    readonly screen: ScreenInfo;
    readonly region: ScreenRegion;
    readonly image: ScreenSize & {
        readonly mediaType: 'image/png';
        readonly bytes: Uint8Array;
    };
    readonly takenAt: string;
    readonly leftOut?: number;
};
export interface ScreenFacility<P> {
    list(request: FacilityRequest<P>): Promise<FacilityResult<readonly ScreenInfo[]>>;
    capture(request: FacilityRequest<P> & {
        readonly screen: ScreenId | null;
        readonly region: ScreenRegion | null;
    }): Promise<FacilityResult<ScreenFrame>>;
}
declare module '../facility.ts' {
    interface EnvironmentFacilities {
        screen: ScreenFacility<unknown>;
    }
}
export declare const screenFacility: FacilityDescriptor<'screen'>;
type FrameGeometry = Readonly<{
    image: ScreenSize;
    region: ScreenRegion;
}>;
export declare function imagePointOnScreen(frame: FrameGeometry, point: ScreenPoint): ScreenPoint;
export declare function screenPointOnDesktop(screen: Pick<ScreenInfo, 'scale' | 'origin'>, point: ScreenPoint): ScreenPoint;
export {};
```

## 声明文件 `facilities/terminal.d.ts`

```ts
import { type FacilityDescriptor, type FacilityRequest, type FacilityResult } from '../facility.ts';
import type { ProcessHandle } from './command.ts';
export type TerminalRef = {
    readonly id: string;
    readonly generation: string;
};
export type TerminalInformation = {
    readonly terminal: TerminalRef;
    readonly state: 'idle' | 'running' | 'invalid' | 'closed';
    readonly observedCwd: string;
};
export type AttachedTerminal = {
    readonly terminal: TerminalRef;
    readonly startedIn: string;
    readonly observedCwd: string;
    readonly openedWith?: string;
};
export interface TerminalRetention<P> {
    attach(request: FacilityRequest<P> & {
        readonly terminal: TerminalRef;
    }): Promise<FacilityResult<AttachedTerminal>>;
    detach(request: FacilityRequest<P> & {
        readonly terminal: TerminalRef;
    }): Promise<FacilityResult<{
        readonly status: 'confirmed' | 'unconfirmed';
    }>>;
}
export type TerminalRetentionOperation = keyof TerminalRetention<unknown>;
export interface TerminalFacility<P> {
    readonly retention?: TerminalRetention<P>;
    create(request: FacilityRequest<P> & {
        readonly cwd: string;
        readonly env: Readonly<Record<string, string>>;
        readonly geometry?: {
            readonly columns: number;
            readonly rows: number;
        };
        readonly retain?: 'scope';
        readonly openedWith?: string;
    }): Promise<FacilityResult<{
        readonly terminal: TerminalRef;
    }>>;
    execute(request: FacilityRequest<P> & {
        readonly terminal: TerminalRef;
        readonly script: string;
        readonly cwd?: string;
        readonly env?: Readonly<Record<string, string>>;
        readonly stdin?: Uint8Array;
    }): Promise<FacilityResult<ProcessHandle>>;
    close(request: FacilityRequest<P> & {
        readonly terminal: TerminalRef;
    }): Promise<FacilityResult<{
        readonly status: 'confirmed' | 'unconfirmed';
    }>>;
    list(request: FacilityRequest<P>): Promise<FacilityResult<readonly TerminalInformation[]>>;
}
declare module '../facility.ts' {
    interface EnvironmentFacilities {
        terminal: TerminalFacility<unknown>;
    }
}
export declare const terminalFacility: FacilityDescriptor<'terminal'>;
```

## 声明文件 `facilities/text-of-file.d.ts`

```ts
import type { Access } from '../identity.ts';
export type TextOfFileAnswer = {
    readonly kind: 'text';
    readonly text: string;
} | {
    readonly kind: 'unknown';
} | {
    readonly kind: 'unreadable';
} | {
    readonly kind: 'notNow';
} | {
    readonly kind: 'late';
};
export type TextOfFile<P> = {
    readonly takes: (name: string) => number | undefined;
    readonly read: (input: {
        readonly access: Access<P>;
        readonly name: string;
        readonly bytes: Uint8Array;
        readonly withinMs: number;
    }) => Promise<TextOfFileAnswer>;
};
```

## 声明文件 `facility.d.ts`

```ts
import type { EnvironmentBinding } from './binding.ts';
import type { Access, OriginRef } from './identity.ts';
export interface EnvironmentFacilities {
}
export type FacilityKey = keyof EnvironmentFacilities & string;
export type FacilityOperation<K extends FacilityKey> = Exclude<keyof EnvironmentFacilities[K], K extends 'command' ? 'retention' | 'containment' : K extends 'terminal' ? 'retention' : never> & string;
export interface FacilityDescriptor<K extends FacilityKey> {
    readonly key: K;
    readonly operations: readonly FacilityOperation<K>[];
    readonly guarded: readonly FacilityOperation<K>[];
}
export interface FacilityRequest<P> {
    readonly requestId: string;
    readonly access: Access<P>;
    readonly origin: OriginRef;
    readonly binding: EnvironmentBinding;
}
export type FacilityReason = 'invalidInput' | 'notAuthorized' | 'notFound' | 'notDirectory' | 'conflict' | 'busy' | 'capacity' | 'unsupported' | 'closed' | 'unavailable' | 'effectUnknown';
export type FacilityResult<T> = {
    readonly kind: 'done';
    readonly requestId: string;
    readonly value: T;
    readonly verifiedDirectories?: readonly string[];
} | {
    readonly kind: 'rejected';
    readonly requestId: string;
    readonly reason: FacilityReason;
} | {
    readonly kind: 'unknown';
    readonly requestId: string;
};
export declare function describeFacility<K extends FacilityKey>(key: K, operations: {
    readonly [O in FacilityOperation<K>]: 'guarded' | 'open';
}): FacilityDescriptor<K>;
```

## 声明文件 `files-scope.d.ts`

```ts
import type { FileSystemFacility } from './facilities/files.ts';
export type FileRoots = string | readonly string[];
export type FileEffect = 'read' | 'write';
export type PathStyle = 'posix' | 'windows';
export type ExcludedRoot = Readonly<{
    root: string;
    below: 'deepest';
    but?: readonly string[];
    why?: string;
}> | Readonly<{
    root: string;
    below: 'all';
    why?: string;
    instead?: string;
}>;
export type FilesScope = Readonly<{
    read?: FileRoots;
    write?: FileRoots;
    except?: Readonly<{
        [E in FileEffect]?: readonly ExcludedRoot[];
    }>;
}>;
export type ScopedFileOperation = Exclude<keyof FileSystemFacility<unknown>, 'close'>;
export declare const fileEffects: Readonly<{
    read: Readonly<{
        path: 'read';
    }>;
    stat: Readonly<{
        path: 'read';
    }>;
    list: Readonly<{
        path: 'read';
    }>;
    search: Readonly<{
        path: 'read';
    }>;
    recoverBatch: Readonly<{
        path: 'read';
    }>;
    listKept: Readonly<{
        path: 'read';
    }>;
    readKept: Readonly<{
        path: 'read';
    }>;
    write: Readonly<{
        path: 'write';
    }>;
    mkdir: Readonly<{
        path: 'write';
    }>;
    remove: Readonly<{
        path: 'write';
    }>;
    commitBatch: Readonly<{
        path: 'write';
    }>;
    move: Readonly<{
        path: 'write';
        target: 'write';
    }>;
    copy: Readonly<{
        path: 'read';
        target: 'write';
    }>;
}>;
export declare function takesWhole(operation: ScopedFileOperation, recursive: boolean): boolean;
export type WindowsPathRefusal = 'form' | 'parent';
export declare function windowsPathSegments(path: string): Readonly<{
    ok: true;
    drive: string;
    segments: readonly string[];
}> | Readonly<{
    ok: false;
    refusal: WindowsPathRefusal;
}>;
export declare function pathParts(path: string, style: PathStyle): readonly string[] | undefined;
export declare function segmentsBelow(root: string, path: string, style: PathStyle): readonly string[] | undefined;
```

## 声明文件 `identity.d.ts`

```ts
export type OriginRef = string & {
    readonly __origin: unique symbol;
};
export type AcquisitionRef = string & {
    readonly __acquisition: unique symbol;
};
export type { Access } from '@omne-harness/legal-identity';
export declare function originRef(text: string): OriginRef;
export declare function acquisitionRef(text: string): AcquisitionRef;
```

## 声明文件 `index.d.ts`

```ts
export { acquisitionRef, originRef } from './identity.ts';
export type { Access, AcquisitionRef, OriginRef } from './identity.ts';
export { destinationAt, destinationOf } from './destination.ts';
export type { Destination, DestinationKey } from './destination.ts';
export { bindingKinds, bindingScope } from './binding.ts';
export type { BindingKind, EnvironmentBinding, EnvironmentContinuity } from './binding.ts';
export type { EnvironmentRequirement, IsolationClaim, IsolationClaims } from './requirement.ts';
export type { HostDevice, HostPrerequisite } from './device.ts';
export { describeFacility } from './facility.ts';
export type { EnvironmentFacilities, FacilityDescriptor, FacilityKey, FacilityOperation, FacilityReason, FacilityRequest, FacilityResult, } from './facility.ts';
export { fileEffects, segmentsBelow, takesWhole, windowsPathSegments } from './files-scope.ts';
export { excludedBelow, excludedRoots, filesScopeKey, scopeRootOf, scopeRoots, scopeStanding, withinScope, } from './scope-standing.ts';
export type { ScopeStanding } from './scope-standing.ts';
export type { ExcludedRoot, FileEffect, FileRoots, FilesScope, PathStyle, ScopedFileOperation, WindowsPathRefusal, } from './files-scope.ts';
export { filesFacility } from './facilities/files.ts';
export { nameGlob } from './facilities/file-search.ts';
export type { ContentCheckedChanges, ExpectedContent, FileBatchOutcome, FileBatchRecognition, FileBatchRef, FileContent, FileBatchCondition, FileBatchEntry, FileContentConflict, FileDigest, FileEntry, FileIdentity, FileInformation, FileKeptRef, FileSetAside, FileSetAsideAt, FileSetAsideFull, FileSetAsideRoom, FileRequest, FileSystemFacility, FileTarget, FileUnsettled, FileVersion, FileWriteResult, HandleGeneration, KeptFile, ObjectToken, } from './facilities/files.ts';
export type { FileSearchEnd, FileSearchHit, FileSearchPattern, FileSearchPosition, FileSearchRejection, FileSearchRequest, FileSkipReason, FileSkips, } from './facilities/file-search.ts';
export type { TextOfFile, TextOfFileAnswer } from './facilities/text-of-file.ts';
export { commandFacility } from './facilities/command.ts';
export type { BetweenSegments, CommandFacility, CommandOutcome, ConfinementReport, DeniedAct, CommandRetention, CommandRetentionOperation, Containment, OutputChunk, OutputCount, OutputPolicy, OutputSummary, ProcessHandle, ResidueReport, ResidueStopReason, RetainedOutput, RetainedOutputFrom, RetainedProcessInformation, RetainedProcessRef, RetainedStreamTail, } from './facilities/command.ts';
export { terminalFacility } from './facilities/terminal.ts';
export type { AttachedTerminal, TerminalFacility, TerminalInformation, TerminalRef, TerminalRetention, TerminalRetentionOperation, } from './facilities/terminal.ts';
export { imagePointOnScreen, screenFacility, screenPointOnDesktop } from './facilities/screen.ts';
export type { ScreenFacility, ScreenFrame, ScreenId, ScreenInfo, ScreenPoint, ScreenRegion, ScreenSize, } from './facilities/screen.ts';
export { isProgramEntry, isProgramFailureName, programFacility } from './facilities/program.ts';
export type { ProgramAnswer, ProgramCall, ProgramDeterminism, ProgramFacility, ProgramLimitName, ProgramLimits, ProgramOutcome, ProgramRun, ProgramRunRequest, } from './facilities/program.ts';
export { GuestCallEnded, GuestFunction } from './facilities/guest-modules.ts';
export type { GuestCallOptions, GuestData, GuestHandle, GuestLimits, GuestLoaded, GuestModules, GuestOutcome, GuestReadiness, GuestUnit, GuestValue, HostBridge, } from './facilities/guest-modules.ts';
export { createRecoveryAccess } from './ports.ts';
export type { FacilityGuard, ManagedResource, ReachAnswer, ReachOpen, ReachQuestion, RecoveryAccess, RecoveryAuthority, ResourceLedger, RetainedProcessLedger, RetainedTerminalLedger, ScopeTerminalRetention, } from './ports.ts';
export type { AcquisitionInspection, AcquisitionQuery, AcquisitionState, Acquired, AllocationCleanup, AllocationFailed, LookupUnknown, OpenedDestination, OriginalAcquisition, OriginalInspection, RecoveryInspection, UnknownAcquisition, EnvironmentAdoption, EnvironmentLease, FacilitySet, InstanceIdentity, LeaseInvalidation, LeaseRelease, Pending, Placement, ProviderIdentity, RegistryInvalidationReason, RejectReason, Rejected, } from './lease.ts';
export type { AcquireInput, AcquisitionListing, AcquisitionSettlement, EnvironmentAction, EnvironmentAuthority, EnvironmentDescription, EnvironmentProvider, ProviderAcquisitionStatus, ProviderQuota, QuotaAnswer, ExecutionEnvironment, OwnedRecovery, PlacementInput, PlatformFacts, ProviderAcquireInput, ProviderAcquisition, ProviderFacts, ProviderRegistrations, RecoveryListing, ResourceRecovery, ResourcesRecovery, Retirement, UnsupportedRecovery, } from './environment.ts';
export { environmentNeedAdoption, environmentNeedSchema } from './need-declaration.ts';
export type { EnvironmentNeedDeclaration } from './need-declaration.ts';
export { environmentNeedSchemaRef } from './need-schema-ref.ts';
export type { EnvironmentNeedProjection } from './need-schema-ref.ts';
export { executionHostFactsBlock, executionPlacementBlock } from './blocks.ts';
export type { ExecutionHostFactsValue, ExecutionPlacementEntry, ExecutionPlacementValue, } from './blocks.ts';
export { judgeRequirement, matchProviders } from './judge.ts';
export type { ProviderCapabilities, ProviderMatch, RequirementRefusal } from './judge.ts';
export type { Issue as DecodeIssue } from './decode.ts';
export { resolvePlacementParamsSchema, acquireParamsSchema, inspectAcquisitionParamsSchema, inspectRecoveryAcquisitionParamsSchema, describeParamsSchema, observeRetainedParamsSchema, recoverOwnedParamsSchema, releaseScopeParamsSchema, recoverResourcesParamsSchema, registerFacilityParamsSchema, registerProviderParamsSchema, resolvePlacementResultSchema, acquireResultSchema, inspectAcquisitionResultSchema, inspectRecoveryAcquisitionResultSchema, describeResultSchema, observeRetainedResultSchema, recoverOwnedResultSchema, releaseScopeResultSchema, recoverResourcesResultSchema, operationSchemas, providerFactsSchema, managedResourceSchema, originalAcquisitionSchema, } from './operation-schemas.ts';
export type { OperationSchema, OperationName } from './operation-schemas.ts';
export type { HostDate } from './blocks.ts';
```

## 声明文件 `judge.d.ts`

```ts
import { type Outcome } from '@omne-harness/operation-result';
import type { EnvironmentBinding } from './binding.ts';
import { type Issue } from './decode.ts';
import type { EnvironmentProvider } from './environment.ts';
import type { Rejected } from './lease.ts';
import type { EnvironmentRequirement } from './requirement.ts';
export type ProviderCapabilities = Pick<EnvironmentProvider, 'bindingKinds' | 'facilities' | 'isolation'>;
export type ProviderMatch<T extends ProviderCapabilities> = Readonly<{
    kind: 'matched';
    provider: T;
    binding: EnvironmentBinding;
}>;
export declare function matchProviders<T extends ProviderCapabilities>(providers: readonly T[], requirement: EnvironmentRequirement): ProviderMatch<T> | Rejected;
export type RequirementRefusal = Readonly<{
    reason: 'invalidInput';
    issues: readonly Issue[];
}>;
export declare function judgeRequirement(value: unknown): Outcome<EnvironmentRequirement, RequirementRefusal>;
```

## 声明文件 `lease.d.ts`

```ts
import type { JsonValue } from '@omne-harness/json-text';
import type { EnvironmentBinding, EnvironmentContinuity } from './binding.ts';
import type { Destination } from './destination.ts';
import type { EnvironmentFacilities, FacilityKey } from './facility.ts';
import type { FilesScope } from './files-scope.ts';
import type { TenantId } from '@omne-harness/legal-identity';
import type { ScopeRef } from '@omne-harness/runtime-context-contract';
import type { AcquisitionRef, OriginRef } from './identity.ts';
import type { ManagedResource, ReachOpen } from './ports.ts';
import type { EnvironmentRequirement } from './requirement.ts';
export type ProviderIdentity = Readonly<{
    name: string;
    generation: string;
    version: string;
}>;
export type InstanceIdentity = Readonly<{
    id: string;
    generation: string;
}>;
export type RejectReason = 'notAuthorized' | 'noMatchingEnvironment' | 'missingFacility' | 'unsupportedFacility' | 'isolationUnconfirmed' | 'referenceExpired' | 'providerUnavailable' | 'ownerStopped' | 'invalidInput' | 'unavailable' | 'ambiguousEnvironment' | 'callerMismatch' | 'quotaExceeded' | 'globalCapacityExceeded' | 'recoveryUnready' | 'acquisitionConflict' | 'allocationNotPerformed';
export type Rejected = Readonly<{
    kind: 'rejected';
    reason: RejectReason;
}>;
export type Placement = Readonly<{
    kind: 'placement';
    requirement: EnvironmentRequirement;
    binding: EnvironmentBinding;
    provider: ProviderIdentity;
    continuity: EnvironmentContinuity;
    quotaDomain: string;
    filesScope?: FilesScope;
}>;
export type RegistryInvalidationReason = 'providerRetired' | 'scopeReleased' | 'registryClosed' | 'released' | 'providerInvalidated';
export type LeaseInvalidation = {
    readonly source: 'registry';
    readonly reason: RegistryInvalidationReason;
} | {
    readonly source: 'provider';
    readonly reason: string;
};
export type LeaseRelease = {
    readonly kind: 'released';
} | {
    readonly kind: 'pending';
    readonly resources: readonly ManagedResource[];
};
export interface EnvironmentLease<K extends FacilityKey = FacilityKey> {
    readonly placement: Placement;
    readonly instance: InstanceIdentity;
    readonly continuity: EnvironmentContinuity;
    facility<F extends K>(key: F): EnvironmentFacilities[F] | undefined;
    readonly invalidated: Promise<LeaseInvalidation>;
    release(): Promise<LeaseRelease>;
}
export type FacilitySet<K extends FacilityKey> = Pick<EnvironmentFacilities, K>;
export type EnvironmentAdoption = Readonly<{
    acquisition: AcquisitionRef;
    origin: OriginRef;
    placement: Placement;
    provider: ProviderIdentity;
    instance: InstanceIdentity;
    continuity: EnvironmentContinuity;
    evidence: JsonValue;
}>;
export type AllocationCleanup = Readonly<{
    kind: 'settled';
}> | Readonly<{
    kind: 'pending';
}> | Readonly<{
    kind: 'unknown';
}>;
export type AcquisitionState = {
    readonly kind: 'acquiring';
} | {
    readonly kind: 'provisional';
} | {
    readonly kind: 'acquired';
    readonly adoption: EnvironmentAdoption;
} | {
    readonly kind: 'rejected';
    readonly reason: RejectReason;
} | {
    readonly kind: 'allocationFailed';
    readonly reason: RejectReason;
    readonly cleanup: AllocationCleanup;
} | {
    readonly kind: 'invalidated';
    readonly adoption: EnvironmentAdoption;
    readonly invalidation: LeaseInvalidation;
} | {
    readonly kind: 'releasing';
    readonly adoption: EnvironmentAdoption;
} | {
    readonly kind: 'pendingRelease';
    readonly adoption: EnvironmentAdoption | null;
    readonly resources: readonly ManagedResource[];
} | {
    readonly kind: 'released';
    readonly adoption: EnvironmentAdoption;
} | {
    readonly kind: 'allocationUnknown';
    readonly acquisition: AcquisitionRef;
} | {
    readonly kind: 'settled';
};
export type Acquired = Readonly<{
    kind: 'acquired';
    lease: EnvironmentLease;
    adoption: EnvironmentAdoption;
}>;
export type Pending = Readonly<{
    kind: 'pending';
    state: Extract<AcquisitionState, {
        readonly kind: 'acquiring' | 'provisional' | 'invalidated' | 'releasing' | 'pendingRelease' | 'released' | 'settled';
    }>;
}>;
export type AllocationFailed = Readonly<{
    kind: 'allocationFailed';
    acquisition: AcquisitionRef;
    reason: RejectReason;
    cleanup: AllocationCleanup;
}>;
export type UnknownAcquisition = Readonly<{
    kind: 'unknown';
    acquisition: AcquisitionRef;
    phase: 'preflight' | 'allocation';
}>;
export type LookupUnknown = Readonly<{
    kind: 'unknown';
    cause: 'authority' | 'scope-binding' | 'provider' | 'quota';
}>;
export type OpenedDestination = Readonly<{
    destination: Destination;
    by: ReachOpen;
}>;
export type OriginalAcquisition = Readonly<{
    tenant: TenantId;
    acquisition: AcquisitionRef;
    origin: OriginRef;
    scope: ScopeRef;
    placement: Placement;
    retentionScope?: ScopeRef;
    opened?: readonly OpenedDestination[];
}>;
export type AcquisitionQuery = Readonly<{
    kind: 'local';
    acquisition: AcquisitionRef;
}> | Readonly<{
    kind: 'original';
    original: OriginalAcquisition;
}>;
type QueryCause = 'authority' | 'scope-binding' | 'provider';
export type OriginalInspection = Readonly<{
    kind: 'original';
    status: 'allocated';
    original: OriginalAcquisition;
    adoption: EnvironmentAdoption | null;
}> | Readonly<{
    kind: 'original';
    status: 'pending';
    original: OriginalAcquisition;
    adoption: EnvironmentAdoption | null;
    phase: 'acquiring' | 'provisional' | 'releasing';
    resources: readonly ManagedResource[];
}> | Readonly<{
    kind: 'original';
    status: 'notAllocated' | 'settled' | 'unrecorded' | 'conflict';
    original: OriginalAcquisition;
}> | Readonly<{
    kind: 'original';
    status: 'allocationFailed';
    original: OriginalAcquisition;
    reason: RejectReason;
    cleanup: AllocationCleanup;
}>;
export type AcquisitionInspection = Readonly<{
    kind: 'known';
    state: AcquisitionState;
}> | Readonly<{
    kind: 'unrecorded';
}> | Readonly<{
    kind: 'invalidInput';
}> | Readonly<{
    kind: 'refused';
    reason: 'notAuthorized' | 'callerMismatch';
}> | Readonly<{
    kind: 'queryUnavailable';
    cause: QueryCause;
}> | Readonly<{
    kind: 'queryUnknown';
    cause: QueryCause;
}> | OriginalInspection;
export type RecoveryInspection = Exclude<AcquisitionInspection, Readonly<{
    kind: 'known' | 'unrecorded';
}>>;
export {};
```

## 声明文件 `need-declaration.d.ts`

```ts
import type { StandardTyped } from '@omne-harness/schema-provider';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { BindingKind } from './binding.ts';
import type { FacilityKey } from './facility.ts';
import type { IsolationClaim } from './requirement.ts';
export type EnvironmentNeedDeclaration = Readonly<{
    facilities: readonly FacilityKey[];
    isolation: readonly IsolationClaim[];
    layers: readonly BindingKind[];
}>;
export declare const environmentNeedSchema: StandardSchemaV1<unknown, EnvironmentNeedDeclaration> & StandardTyped<EnvironmentNeedDeclaration>;
export declare const environmentNeedAdoption: Readonly<{
    owner: 'execution-environment';
    name: 'environment-need';
    revision: '1';
    digest: `sha256:${string}`;
}>;
```

## 声明文件 `need-schema-ref.d.ts`

```ts
import { type SchemaRef } from '@omne-harness/schema-provider';
import { z } from 'zod';
declare const needShape: z.ZodObject<{
    facilities: z.ZodArray<z.ZodString>;
    isolation: z.ZodArray<z.ZodString>;
    layers: z.ZodArray<z.ZodEnum<{
        host_machine: "host_machine";
        session_sandbox: "session_sandbox";
        stateless_sandbox: "stateless_sandbox";
        tenant_sandbox: "tenant_sandbox";
    }>>;
}, z.core.$strict>;
export type EnvironmentNeedProjection = z.output<typeof needShape>;
export declare const environmentNeedSchemaRef: SchemaRef<EnvironmentNeedProjection>;
export {};
```

## 声明文件 `operation-schemas.d.ts`

```ts
import type { StandardTyped } from '@omne-harness/schema-provider';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { ExecutionEnvironment, EnvironmentProvider } from './environment.ts';
import type { OriginalAcquisition } from './lease.ts';
export type OperationSchema<T> = StandardSchemaV1<unknown, T> & StandardTyped<T>;
export type OperationName = keyof ExecutionEnvironment<unknown> | 'registerFacility' | 'registerProvider';
export declare const resolvePlacementParamsSchema: OperationSchema<Parameters<ExecutionEnvironment<unknown>['resolvePlacement']>>;
export declare const acquireParamsSchema: OperationSchema<Parameters<ExecutionEnvironment<unknown>['acquire']>>;
export declare const inspectAcquisitionParamsSchema: OperationSchema<Parameters<ExecutionEnvironment<unknown>['inspectAcquisition']>>;
export declare const inspectRecoveryAcquisitionParamsSchema: OperationSchema<Parameters<ExecutionEnvironment<unknown>['inspectRecoveryAcquisition']>>;
export declare const describeParamsSchema: OperationSchema<Parameters<ExecutionEnvironment<unknown>['describe']>>;
export declare const observeRetainedParamsSchema: OperationSchema<Parameters<ExecutionEnvironment<unknown>['observeRetained']>>;
export declare const recoverOwnedParamsSchema: OperationSchema<Parameters<ExecutionEnvironment<unknown>['recoverOwned']>>;
export declare const releaseScopeParamsSchema: OperationSchema<Parameters<ExecutionEnvironment<unknown>['releaseScope']>>;
export declare const recoverResourcesParamsSchema: OperationSchema<Parameters<ExecutionEnvironment<unknown>['recoverResources']>>;
export declare const registerFacilityParamsSchema: OperationSchema<[
    Readonly<{
        key: import('./facility.ts').FacilityKey;
        operations: readonly string[];
        guarded: readonly string[];
    }>
]>;
export declare const registerProviderParamsSchema: OperationSchema<[
    EnvironmentProvider
]>;
export declare const resolvePlacementResultSchema: OperationSchema<Awaited<ReturnType<ExecutionEnvironment<unknown>['resolvePlacement']>>>;
export declare const acquireResultSchema: OperationSchema<Awaited<ReturnType<ExecutionEnvironment<unknown>['acquire']>>>;
export declare const inspectAcquisitionResultSchema: OperationSchema<Awaited<ReturnType<ExecutionEnvironment<unknown>['inspectAcquisition']>>>;
export declare const inspectRecoveryAcquisitionResultSchema: OperationSchema<Awaited<ReturnType<ExecutionEnvironment<unknown>['inspectRecoveryAcquisition']>>>;
export declare const describeResultSchema: OperationSchema<Awaited<ReturnType<ExecutionEnvironment<unknown>['describe']>>>;
export declare const observeRetainedResultSchema: OperationSchema<Awaited<ReturnType<ExecutionEnvironment<unknown>['observeRetained']>>>;
export declare const recoverOwnedResultSchema: OperationSchema<Awaited<ReturnType<ExecutionEnvironment<unknown>['recoverOwned']>>>;
export declare const releaseScopeResultSchema: OperationSchema<Awaited<ReturnType<ExecutionEnvironment<unknown>['releaseScope']>>>;
export declare const recoverResourcesResultSchema: OperationSchema<Awaited<ReturnType<ExecutionEnvironment<unknown>['recoverResources']>>>;
export declare const providerFactsSchema: StandardSchemaV1<unknown, Readonly<{
    provider: string;
    generation: string;
    version: string;
    platform: import("./environment.ts").PlatformFacts;
    facilities: readonly import("./facility.ts").FacilityKey[];
    isolation: readonly import("./requirement.ts").IsolationClaim[];
    prerequisites: 'satisfied' | 'unsatisfied' | 'unknown';
}>> & StandardTyped<Readonly<{
    provider: string;
    generation: string;
    version: string;
    platform: import("./environment.ts").PlatformFacts;
    facilities: readonly import("./facility.ts").FacilityKey[];
    isolation: readonly import("./requirement.ts").IsolationClaim[];
    prerequisites: 'satisfied' | 'unsatisfied' | 'unknown';
}>>;
export declare const managedResourceSchema: StandardSchemaV1<unknown, {
    readonly key: string;
    readonly provider: string;
    readonly reference: import("@omne-harness/json-text").JsonValue;
}> & StandardTyped<{
    readonly key: string;
    readonly provider: string;
    readonly reference: import("@omne-harness/json-text").JsonValue;
}>;
export declare const originalAcquisitionSchema: OperationSchema<OriginalAcquisition>;
type EnvironmentSchemas = {
    readonly [K in keyof ExecutionEnvironment<unknown>]: Readonly<{
        params: OperationSchema<Parameters<ExecutionEnvironment<unknown>[K]>>;
        result: OperationSchema<Awaited<ReturnType<ExecutionEnvironment<unknown>[K]>>>;
    }>;
};
export declare const operationSchemas: EnvironmentSchemas & Readonly<{
    registerFacility: Readonly<{
        params: typeof registerFacilityParamsSchema;
    }>;
    registerProvider: Readonly<{
        params: typeof registerProviderParamsSchema;
    }>;
}>;
export {};
```

## 声明文件 `ports.d.ts`

```ts
import type { JsonValue } from '@omne-harness/json-text';
import type { ScopeRef } from '@omne-harness/runtime-context-contract';
import type { Destination } from './destination.ts';
import type { FacilityKey, FacilityRequest } from './facility.ts';
import type { OriginRef } from './identity.ts';
export interface ManagedResource {
    readonly key: string;
    readonly provider: string;
    readonly reference: JsonValue;
}
export type ReachOpen = Readonly<{
    kind: 'open';
    because: string;
    only?: 'public';
}>;
export type ReachAnswer = ReachOpen | Readonly<{
    kind: 'shut';
    why: string;
    next?: string;
}> | Readonly<{
    kind: 'unavailable';
}>;
export type ReachQuestion = Readonly<{
    destination: Destination;
    signal: AbortSignal;
}>;
export interface FacilityGuard<P> {
    authorize(facility: FacilityKey, operation: string, request: FacilityRequest<P>): Promise<'authorized' | 'notAuthorized' | 'unavailable'>;
    reach?(question: ReachQuestion & Readonly<{
        origin: OriginRef;
    }>): Promise<ReachAnswer>;
}
export interface ResourceLedger {
    readonly closed: AbortSignal;
    plan(resource: ManagedResource): Promise<'recorded' | 'conflict' | 'closed' | 'unavailable'>;
    permit(key: string): Promise<'confirmed' | 'closed' | 'unavailable'>;
    adopt(key: string): Promise<'confirmed' | 'closed' | 'unavailable'>;
    stopped(key: string, status: 'confirmed' | 'unconfirmed'): Promise<'recorded' | 'unavailable'>;
}
export type RetainedTerminalLedger = Pick<ResourceLedger, 'closed' | 'plan' | 'permit' | 'stopped'>;
export type RetainedProcessLedger = Pick<ResourceLedger, 'closed' | 'plan' | 'adopt' | 'stopped'> & {
    ended?(key: string): Promise<'confirmed' | 'none' | 'unavailable'>;
};
export type ScopeTerminalRetention = Readonly<{
    scope: ScopeRef;
    ledger: RetainedTerminalLedger;
    processes?: RetainedProcessLedger;
}>;
declare const recoveryAccessMark: unique symbol;
export interface RecoveryAccess {
    readonly [recoveryAccessMark]: true;
}
export declare function createRecoveryAccess(): RecoveryAccess;
export declare function isRecoveryAccess(value: unknown): value is RecoveryAccess;
export interface RecoveryAuthority {
    authorizeRecovery(access: RecoveryAccess, scope: ScopeRef, resources: readonly ManagedResource[]): Promise<'authorized' | 'notAuthorized' | 'unavailable'>;
}
export {};
```

## 声明文件 `requirement.d.ts`

```ts
import type { EnvironmentBinding } from './binding.ts';
import type { FacilityKey } from './facility.ts';
export interface IsolationClaims {
    readonly process: true;
    readonly 'filesystem-root': true;
    readonly 'network-none': true;
    readonly 'restricted-js': true;
    readonly 'files-confined': true;
    readonly 'egress-decided': true;
}
export type IsolationClaim = keyof IsolationClaims & string;
export interface EnvironmentRequirement {
    readonly allowedBindings: readonly EnvironmentBinding[];
    readonly facilities: readonly FacilityKey[];
    readonly isolation: readonly IsolationClaim[];
}
```

## 声明文件 `scope-standing.d.ts`

```ts
import { type ExcludedRoot, type FileEffect, type FilesScope, type PathStyle } from './files-scope.ts';
export type ScopeStanding = Readonly<{
    kind: 'inside';
}> | Readonly<{
    kind: 'outside';
}> | Readonly<{
    kind: 'excluded';
    by: ExcludedRoot;
}>;
export declare function scopeRoots(scope: FilesScope, effect: FileEffect): readonly string[] | undefined;
export declare function excludedRoots(scope: FilesScope, effect: FileEffect): readonly ExcludedRoot[];
export declare function scopeStanding(scope: FilesScope, effect: FileEffect, path: string, style: PathStyle): ScopeStanding;
export declare function scopeRootOf(scope: FilesScope, effect: FileEffect, path: string, style: PathStyle): string | undefined;
export declare function withinScope(scope: FilesScope, effect: FileEffect, path: string, style: PathStyle): boolean;
export declare function excludedBelow(scope: FilesScope, effect: FileEffect, path: string, style: PathStyle): ExcludedRoot | undefined;
type SideKey = string | readonly string[] | null;
type ExcludedKey = Readonly<Record<ExcludedRoot['below'] | 'but', readonly string[]>> | null;
type FilesScopeKey = readonly [
    read: SideKey,
    write: SideKey,
    notRead: ExcludedKey,
    notWrite: ExcludedKey
];
export declare function filesScopeKey(scope: FilesScope | undefined): FilesScopeKey | null;
export {};
```

## 声明文件 `testing/case.d.ts`

```ts
export type ConformanceCase = Readonly<{
    name: string;
    run(): Promise<void>;
}>;
export declare class NotApplicable extends Error {
}
export type CaseVerdict = Readonly<{
    name: string;
    status: 'pass' | 'not-applicable';
    reason?: string;
}>;
export declare function runConformanceCase(test: ConformanceCase): Promise<CaseVerdict>;
export declare function bounded<T>(promise: Promise<T>, ms: number): Promise<T>;
```

## 声明文件 `testing/command-retention-conformance.d.ts`

```ts
import type { CommandFacility, FacilityRequest, RetainedProcessRef } from '../index.ts';
import { type ConformanceCase } from './case.ts';
type StartRequest = Parameters<CommandFacility<unknown>['start']>[0];
export type CommandRetentionBody = Pick<StartRequest, 'executable' | 'args' | 'cwd' | 'env' | 'outputMode'>;
export type CommandRetentionAcquisition = Readonly<{
    facility: CommandFacility<unknown>;
    request(): FacilityRequest<unknown>;
}>;
export type CommandRetentionSubject = Readonly<{
    acquisition: CommandRetentionAcquisition;
    elsewhere: CommandRetentionAcquisition;
    commands: Readonly<{
        clean(): CommandRetentionBody;
        leftover(): CommandRetentionBody;
        writing?(): Readonly<{
            body: CommandRetentionBody;
            after: Uint8Array;
        }>;
    }>;
    closeScope(): Promise<void>;
    domainStopped(process: RetainedProcessRef): Promise<boolean>;
    stopsIssued?(process: RetainedProcessRef): Promise<number>;
    refusing?: CommandRetentionAcquisition;
    withoutEnded?: CommandRetentionAcquisition;
    unbound?: CommandRetentionAcquisition;
    dispose?(): Promise<void>;
}>;
export type CommandRetentionOptions = Readonly<{
    subject(): CommandRetentionSubject | Promise<CommandRetentionSubject>;
    waitMs?: number;
}>;
export declare function commandRetentionConformance(options: CommandRetentionOptions): readonly ConformanceCase[];
export {};
```

## 声明文件 `testing/content-changes-conformance.d.ts`

```ts
import type { FileRequest, FileSystemFacility } from '../index.ts';
import { type ConformanceCase } from './case.ts';
export type ContentChangesSubject = Readonly<{
    facility: FileSystemFacility<unknown>;
    directory: string;
    by: 'exchange' | 'link';
    request(path: string, objectAt?: string): Promise<FileRequest<unknown>>;
    put(path: string, text: string): Promise<void>;
    textAt(path: string): Promise<string | undefined>;
    onceChecked?(act: () => Promise<void>): void;
    dispose?(): Promise<void>;
}>;
export type ContentChangesOptions = Readonly<{
    subject(): ContentChangesSubject | Promise<ContentChangesSubject>;
}>;
export declare const contentChangesConformance: ({ subject, }: ContentChangesOptions) => readonly ConformanceCase[];
```

## 声明文件 `testing/doubles.d.ts`

```ts
import { type TenantId } from '@omne-harness/legal-identity';
import type { AuthorityDecision, ScopeBinding, ScopeBindingSource, ScopeRef } from '@omne-harness/runtime-context-contract';
import type { Access, AcquisitionListing, AcquisitionSettlement, EnvironmentAction, EnvironmentAuthority, OriginalAcquisition, ProviderAcquisitionStatus, QuotaAnswer, EnvironmentProvider, EnvironmentFacilities, EnvironmentBinding, EnvironmentContinuity, FacilityGuard, FacilityKey, LeaseInvalidation, LeaseRelease, ManagedResource, ProviderAcquireInput, ProviderAcquisition, RecoveryAuthority, RecoveryListing, ResourceLedger, ResourceRecovery, RetainedProcessInformation, Retirement } from '../index.ts';
export type ProviderScript = Readonly<{
    name?: string;
    generation?: string;
    version?: string;
    quotaDomain?: string;
    quota?: (tenant: TenantId) => Promise<QuotaAnswer>;
    inspect?: (original: OriginalAcquisition) => Promise<ProviderAcquisitionStatus>;
    list?: (scope: ScopeRef) => Promise<AcquisitionListing>;
    settle?: (original: OriginalAcquisition) => Promise<AcquisitionSettlement>;
    bindingKinds?: EnvironmentProvider['bindingKinds'];
    continuity?: EnvironmentContinuity;
    facilities?: readonly FacilityKey[];
    isolation?: EnvironmentProvider['isolation'];
    lease?: Partial<EnvironmentFacilities>;
    acquire?: (input: ProviderAcquireInput) => Promise<ProviderAcquisition>;
    beforeAcquire?: (input: ProviderAcquireInput) => void | Promise<void>;
    afterAcquire?: (input: ProviderAcquireInput, receipt: ProviderAcquisition) => Promise<ProviderAcquisition>;
    receiptBinding?: EnvironmentBinding;
    extraReceiptFields?: Readonly<Record<string, unknown>>;
    release?: () => Promise<LeaseRelease>;
    retire?: () => Promise<Retirement>;
    recoverable?: {
        list(scope: ProviderAcquireInput['scope']): Promise<RecoveryListing>;
        recover(resource: ManagedResource): Promise<ResourceRecovery>;
    };
    retained?: (scope: ScopeRef, tenant: TenantId) => Promise<readonly RetainedProcessInformation[] | 'unavailable'>;
}>;
export declare function createScriptedEnvironmentProvider(script?: ProviderScript): EnvironmentProvider & {
    durability: 'none';
    calls: {
        acquire: number;
        release: number;
        retire: number;
        start: number;
        list: number;
        recover: number;
        quota: number;
        inspect: number;
        listAcquisitions: number;
        settle: number;
        retained: number;
    };
    invalidateLeases(value: LeaseInvalidation): void;
};
export type ScriptedEnvironmentProvider = ReturnType<typeof createScriptedEnvironmentProvider>;
export declare function createMemoryResourceLedger(answers?: Partial<{
    plan: 'recorded' | 'conflict' | 'closed' | 'unavailable';
    permit: 'confirmed' | 'closed' | 'unavailable';
    adopt: 'confirmed' | 'closed' | 'unavailable';
    stopped: 'recorded' | 'unavailable';
}>): {
    durability: 'none';
    ledger: ResourceLedger;
    calls: {
        method: 'plan' | 'permit' | 'adopt' | 'stopped';
        key: string;
    }[];
    close(): void;
};
export type MemoryResourceLedger = ReturnType<typeof createMemoryResourceLedger>;
export declare function createScriptedFacilityGuard<P>(answer?: 'authorized' | 'notAuthorized' | 'unavailable'): FacilityGuard<P> & {
    durability: 'none';
    calls: {
        facility: FacilityKey;
        operation: string;
    }[];
};
export declare function createScriptedRecoveryAuthority(answer?: 'authorized' | 'notAuthorized' | 'unavailable'): RecoveryAuthority & {
    readonly durability: 'none';
};
export type EnvironmentAuthorityScript<P> = (access: Access<P>, action: EnvironmentAction) => AuthorityDecision<P> | undefined;
export declare function createScriptedEnvironmentAuthority<P>(): EnvironmentAuthority<P> & {
    durability: 'none';
    calls: {
        access: Access<P>;
        action: EnvironmentAction;
    }[];
    script(next: EnvironmentAuthorityScript<P> | undefined): void;
    revokeAll(): void;
};
export type ScriptedScopeBindings = ScopeBindingSource & Readonly<{
    durability: 'none';
    calls: readonly ScopeRef[];
    bind(scope: ScopeRef, tenant: TenantId): void;
    answer(scope: ScopeRef, binding: ScopeBinding): void;
}>;
export declare function createScriptedScopeBindings(): ScriptedScopeBindings;
export type ScriptedFacilityGuard<P> = ReturnType<typeof createScriptedFacilityGuard<P>>;
export type ScriptedEnvironmentAuthority<P> = ReturnType<typeof createScriptedEnvironmentAuthority<P>>;
export type ScriptedRecoveryAuthority = ReturnType<typeof createScriptedRecoveryAuthority>;
```

## 声明文件 `testing/environment-conformance.d.ts`

```ts
import type { ScopeBindingSource } from '@omne-harness/runtime-context-contract';
import { type Access, type EnvironmentAuthority, type ExecutionEnvironment, type ProviderRegistrations, type ProviderAcquireInput, type RecoveryAccess } from '../index.ts';
import { type ConformanceCase } from './case.ts';
export type EnvironmentConformancePorts<P> = Readonly<{
    authority: EnvironmentAuthority<P>;
    bindings: ScopeBindingSource;
}>;
export type EnvironmentConformanceSubject<P> = Readonly<{
    environment: ExecutionEnvironment<P> & ProviderRegistrations;
    access: Access<P>;
    otherAccess?: Access<P>;
    scope: ProviderAcquireInput['scope'];
    recoveryAccess?: RecoveryAccess;
    hooks?: {
        close?(): Promise<void>;
    };
    dispose?(): Promise<void>;
}>;
export type EnvironmentConformanceOptions<P> = Readonly<{
    subject(ports: EnvironmentConformancePorts<P>): EnvironmentConformanceSubject<P> | Promise<EnvironmentConformanceSubject<P>>;
    waitMs?: number;
}>;
export declare function executionEnvironmentConformance<P>(options: EnvironmentConformanceOptions<P>): readonly ConformanceCase[];
```

## 声明文件 `testing/guest-modules-conformance.d.ts`

```ts
import { type GuestModules } from '../index.ts';
import { type ConformanceCase } from './case.ts';
export type GuestModulesSubject = Readonly<{
    modules: GuestModules;
    close(): Promise<void>;
}>;
export type GuestModulesConformanceOptions = Readonly<{
    subject(): Promise<GuestModulesSubject>;
    waitMs?: number;
}>;
export declare const guestModulesConformanceNames: readonly [
    'guest-answers-and-hands-out-functions',
    'guest-throws',
    'guest-calls-the-host-through-this-call-only',
    'guest-ports-close-when-the-call-settles',
    'guest-endless-loop-times-out-and-serves-again',
    'guest-wait-on-the-host-times-out',
    'guest-memory-runs-out',
    'guest-stack-runs-out',
    'guest-output-is-bounded',
    'guest-imports-only-its-own-files',
    'guest-reaches-no-host-object',
    'guest-bridge-carries-data-only',
    'guest-late-answer-is-not-delivered',
    'guest-unresponsive-thread-ends-only-its-tenant',
    'guest-unloaded-answers-closed',
    'guest-idle-thread-is-evaluated-again',
    'guest-has-timers-and-text',
    'guest-bytes-cross-the-bridge',
    'guest-has-blobs-streams-and-compression',
    'guest-function-of-another-unit-is-not-called'
];
export declare function guestModulesConformance(options: GuestModulesConformanceOptions): readonly ConformanceCase[];
```

## 声明文件 `testing/index.d.ts`

```ts
export { NotApplicable, runConformanceCase, type ConformanceCase, type CaseVerdict, } from './case.ts';
export { environmentProviderConformance, type ProviderConformanceOptions, type ProviderConformanceSubject, } from './provider-conformance.ts';
export { executionEnvironmentConformance, type EnvironmentConformanceOptions, type EnvironmentConformanceSubject, type EnvironmentConformancePorts, } from './environment-conformance.ts';
export { createScriptedEnvironmentProvider, createMemoryResourceLedger, createScriptedFacilityGuard, createScriptedRecoveryAuthority, createScriptedEnvironmentAuthority, createScriptedScopeBindings, type EnvironmentAuthorityScript, type ScriptedEnvironmentAuthority, type ScriptedScopeBindings, type ProviderScript, type ScriptedEnvironmentProvider, type MemoryResourceLedger, type ScriptedFacilityGuard, type ScriptedRecoveryAuthority, } from './doubles.ts';
export { createMemoryFileSystem, type MemoryFileSystem, type MemoryFileSystemOptions, } from './memory-files.ts';
export { createScriptedCommandFacility, createScriptedRetentionStore, type CommandScript, type ScriptedCommandAnswer, type ScriptedCommandFacility, type ScriptedCommandOptions, type ScriptedRetentionStore, } from './scripted-command.ts';
export { createScriptedTerminalFacility, type TerminalScript, type ScriptedTerminalAnswer, type ScriptedTerminalFacility, } from './scripted-terminal.ts';
export { contentChangesConformance, type ContentChangesOptions, type ContentChangesSubject, } from './content-changes-conformance.ts';
export { terminalFacilityConformance, type TerminalConformanceAcquisition, type TerminalConformanceSubject, type TerminalConformanceOptions, } from './terminal-conformance.ts';
export { createScriptedScreenFacility, scriptedScreenPng, type ScreenScript, type ScriptedScreenFacility, } from './scripted-screen.ts';
export { screenFacilityConformance, type ScreenConformanceSubject, type ScreenConformanceOptions, } from './screen-conformance.ts';
export { commandRetentionConformance, type CommandRetentionAcquisition, type CommandRetentionBody, type CommandRetentionOptions, type CommandRetentionSubject, } from './command-retention-conformance.ts';
export { programConformanceNames, programFacilityConformance, type ProgramConformanceSubject, type ProgramConformanceOptions, } from './program-conformance.ts';
export { guestModulesConformance, guestModulesConformanceNames, type GuestModulesConformanceOptions, type GuestModulesSubject, } from './guest-modules-conformance.ts';
```

## 声明文件 `testing/memory-files.d.ts`

```ts
import type { FacilityOperation, FileSystemFacility, ObjectToken } from '../index.ts';
export type MemoryFileSystemOptions = Readonly<{
    files?: Readonly<Record<string, string | Uint8Array>>;
    directories?: readonly string[];
}>;
export type MemoryFileSystem<P = unknown> = Readonly<{
    durability: 'none';
    facility: FileSystemFacility<P>;
    objectToken(path: string): ObjectToken | undefined;
    peek(path: string): Uint8Array | undefined;
    calls: readonly Readonly<{
        operation: FacilityOperation<'files'>;
        path: string;
    }>[];
    close(): void;
}>;
export declare function createMemoryFileSystem<P = unknown>(options?: MemoryFileSystemOptions): MemoryFileSystem<P>;
```

## 声明文件 `testing/program-conformance.d.ts`

```ts
import type { FacilityRequest, ProgramFacility } from '../index.ts';
import { type ConformanceCase } from './case.ts';
export type ProgramConformanceSubject = Readonly<{
    facility: ProgramFacility<unknown>;
    request(): FacilityRequest<unknown>;
    dispose?(): Promise<void>;
}>;
export type ProgramConformanceOptions = Readonly<{
    subject(): ProgramConformanceSubject | Promise<ProgramConformanceSubject>;
    waitMs?: number;
    stallMs?: number;
}>;
export declare const programConformanceNames: readonly [
    'program.returns',
    'program.calls-in-order',
    'program.parallel-in-flight',
    'program.no-host-in-reach',
    'program.fresh-domain',
    'program.runaways-end',
    'program.waiting-is-not-compute',
    'program.call-and-output-limits',
    'program.invalid-output',
    'program.syntax',
    'program.types-are-erased',
    'program.failures',
    'program.thrown-lines',
    'program.abort',
    'program.answers',
    'program.refusals',
    'program.deterministic',
    'program.lines'
];
export declare function programFacilityConformance(options: ProgramConformanceOptions): readonly ConformanceCase[];
```

## 声明文件 `testing/provider-conformance.d.ts`

```ts
import { type EnvironmentProvider, type EnvironmentLease, type FacilityResult, type EnvironmentBinding, type ProviderAcquireInput, type FacilityKey } from '../index.ts';
import { type ConformanceCase } from './case.ts';
export type ProviderConformanceSubject = Readonly<{
    provider: EnvironmentProvider;
    binding: EnvironmentBinding;
    scope: ProviderAcquireInput['scope'];
    tenant: ProviderAcquireInput['tenant'];
    facility: FacilityKey;
    hooks?: {
        prepareHeldOperation?(context: Readonly<{
            lease: EnvironmentLease;
            input: ProviderAcquireInput;
        }>): Promise<{
            run(): Promise<FacilityResult<unknown>>;
            effectSnapshot(): Promise<unknown>;
        }>;
        holdNextOperation?(): Promise<{
            entered: Promise<void>;
            release(): void;
            operation(): Promise<unknown>;
        }>;
    };
    dispose?(): Promise<void>;
}>;
export type ProviderConformanceOptions = Readonly<{
    subject(): ProviderConformanceSubject | Promise<ProviderConformanceSubject>;
    waitMs?: number;
}>;
export declare function environmentProviderConformance(options: ProviderConformanceOptions): readonly ConformanceCase[];
```

## 声明文件 `testing/screen-conformance.d.ts`

```ts
import type { FacilityRequest, ScreenFacility } from '../index.ts';
import { type ConformanceCase } from './case.ts';
export type ScreenConformanceSubject = Readonly<{
    facility: ScreenFacility<unknown>;
    request(): FacilityRequest<unknown>;
    control?: {
        revoke(): void | Promise<void>;
    };
    dispose?(): Promise<void>;
}>;
export type ScreenConformanceOptions = Readonly<{
    subject(): ScreenConformanceSubject | Promise<ScreenConformanceSubject>;
    waitMs?: number;
}>;
export declare function screenFacilityConformance(options: ScreenConformanceOptions): readonly ConformanceCase[];
```

## 声明文件 `testing/scripted-command.d.ts`

```ts
import type { CommandFacility, CommandOutcome, FacilityReason, OutputChunk, ProcessHandle, RetainedProcessRef } from '../index.ts';
export type ScriptedCommandAnswer = Readonly<{
    kind: 'started';
    output?: readonly Readonly<{
        stream: OutputChunk['stream'];
        data: string | Uint8Array;
    }>[];
    outcome?: CommandOutcome;
    runs?: 'exit' | 'untilStop';
    stop?: 'confirmed' | 'unconfirmed';
    leaves?: number | 'unknown';
    afterHandover?: readonly Readonly<{
        stream: OutputChunk['stream'];
        data: string | Uint8Array;
    }>[];
}> | Readonly<{
    kind: 'rejected';
    reason: FacilityReason;
}> | Readonly<{
    kind: 'unknown';
}>;
type StartRequest<P> = Parameters<CommandFacility<P>['start']>[0];
export type CommandScript<P = unknown> = (request: StartRequest<P>) => ScriptedCommandAnswer | Promise<ScriptedCommandAnswer>;
export type ScriptedRetentionStore = Readonly<{
    closeScope(scope: string): void;
    stopped(process: RetainedProcessRef): boolean;
    stopsIssued(process: RetainedProcessRef): number;
}>;
export declare function createScriptedRetentionStore(): ScriptedRetentionStore;
export type ScriptedCommandOptions = Readonly<{
    retention?: Readonly<{
        store: ScriptedRetentionStore;
        scope: string;
        ledger?: boolean;
        ended?: boolean;
        refuse?: readonly ('stop' | 'output')[];
    }>;
}>;
export type ScriptedCommandFacility<P = unknown> = Readonly<{
    durability: 'none';
    facility: CommandFacility<P>;
    calls: readonly StartRequest<P>[];
    stops: readonly StopRecord[];
    close(): void;
}>;
type StopRecord = Readonly<{
    process: ProcessHandle['process'];
    mode: 'graceful' | 'forced';
    answer: 'confirmed' | 'unconfirmed';
}>;
export declare function createScriptedCommandFacility<P = unknown>(script: CommandScript<P>, options?: ScriptedCommandOptions): ScriptedCommandFacility<P>;
export {};
```

## 声明文件 `testing/scripted-process.d.ts`

```ts
import type { ProcessHandle } from '../index.ts';
import type { ScriptedCommandAnswer } from './scripted-command.ts';
type Started = Extract<ScriptedCommandAnswer, {
    kind: 'started';
}>;
export type ScriptedStopRecord = Readonly<{
    process: ProcessHandle['process'];
    mode: 'graceful' | 'forced';
    answer: 'confirmed' | 'unconfirmed';
}>;
export type ScriptedProcess = Readonly<{
    handle: ProcessHandle;
    settled: boolean;
    complete(): void;
}>;
export declare function createScriptedProcess({ mode, answer, identity, onStop, }: {
    mode: ProcessHandle['outputMode'];
    answer: Started;
    identity: ProcessHandle['process'];
    onStop(record: ScriptedStopRecord): void;
}): ScriptedProcess;
export {};
```

## 声明文件 `testing/scripted-screen.d.ts`

```ts
import type { ScreenFacility, ScreenInfo } from '../index.ts';
export type ScreenScript = Readonly<{
    screens: readonly ScreenInfo[];
    takenAt?: string;
}>;
export type ScriptedScreenFacility = Readonly<{
    facility: ScreenFacility<unknown>;
    revoke(): void;
}>;
export declare function scriptedScreenPng(width: number, height: number): Uint8Array;
export declare function createScriptedScreenFacility(script: ScreenScript): ScriptedScreenFacility;
```

## 声明文件 `testing/scripted-terminal.d.ts`

```ts
import type { TerminalFacility, TerminalRef } from '../index.ts';
import type { ScriptedCommandAnswer } from './scripted-command.ts';
import { type ScriptedStopRecord } from './scripted-process.ts';
type ExecuteRequest<P> = Parameters<TerminalFacility<P>['execute']>[0];
export type ScriptedTerminalAnswer = (Extract<ScriptedCommandAnswer, {
    kind: 'started';
}> & {
    readonly observedCwd?: string;
}) | Exclude<ScriptedCommandAnswer, {
    kind: 'started';
}>;
export type TerminalScript<P = unknown> = (request: ExecuteRequest<P>, base: Readonly<{
    observedCwd: string;
    env: Readonly<Record<string, string>>;
}>) => ScriptedTerminalAnswer | Promise<ScriptedTerminalAnswer>;
export type ScriptedTerminalFacility<P = unknown> = Readonly<{
    durability: 'none';
    facility: TerminalFacility<P>;
    calls: readonly ExecuteRequest<P>[];
    stops: readonly ScriptedStopRecord[];
    close(): void;
    invalidate(terminal: TerminalRef): void;
    finish(terminal: TerminalRef): Promise<void>;
}>;
export declare function createScriptedTerminalFacility<P = unknown>(script: TerminalScript<P>): ScriptedTerminalFacility<P>;
export {};
```

## 声明文件 `testing/terminal-conformance.d.ts`

```ts
import type { FacilityRequest, ProcessHandle, TerminalFacility, TerminalRef } from '../index.ts';
import { type ConformanceCase } from './case.ts';
export type TerminalConformanceAcquisition = Readonly<{
    facility: TerminalFacility<unknown>;
    createRequest: Parameters<TerminalFacility<unknown>['create']>[0];
    request(): FacilityRequest<unknown>;
    executeRequest(terminal: TerminalRef): Parameters<TerminalFacility<unknown>['execute']>[0];
}>;
export type TerminalConformanceSubject = Readonly<{
    acquisitions: readonly [
        TerminalConformanceAcquisition,
        TerminalConformanceAcquisition
    ];
    control?: {
        start(acquisition: TerminalConformanceAcquisition, terminal: TerminalRef): Promise<ProcessHandle>;
        finish(process: ProcessHandle): Promise<void>;
        stopMode: 'graceful' | 'forced';
        stopAnswer: 'confirmed' | 'unconfirmed';
        closeAnswer: 'confirmed' | 'unconfirmed';
    };
    dispose?(): Promise<void>;
}>;
export type TerminalConformanceOptions = Readonly<{
    subject(): TerminalConformanceSubject | Promise<TerminalConformanceSubject>;
    waitMs?: number;
}>;
export declare function terminalFacilityConformance(options: TerminalConformanceOptions): readonly ConformanceCase[];
```
