export { acquisitionRef, originRef } from './identity.ts'
export type { Access, AcquisitionRef, OriginRef } from './identity.ts'

export { destinationAt, destinationOf } from './destination.ts'
export type { Destination, DestinationKey } from './destination.ts'

export { bindingKinds, bindingScope } from './binding.ts'
export type { BindingKind, EnvironmentBinding, EnvironmentContinuity } from './binding.ts'

export type { EnvironmentRequirement, IsolationClaim, IsolationClaims } from './requirement.ts'

export type { HostDevice, HostPrerequisite } from './device.ts'

export { describeFacility } from './facility.ts'
export type {
  EnvironmentFacilities,
  FacilityDescriptor,
  FacilityKey,
  FacilityOperation,
  FacilityReason,
  FacilityRequest,
  FacilityResult,
} from './facility.ts'

export { fileEffects, segmentsBelow, takesWhole, windowsPathSegments } from './files-scope.ts'
export {
  excludedBelow,
  excludedRoots,
  filesScopeKey,
  scopeRootOf,
  scopeRoots,
  scopeStanding,
  withinScope,
} from './scope-standing.ts'
export type { ScopeStanding } from './scope-standing.ts'
export type {
  ExcludedRoot,
  FileEffect,
  FileRoots,
  FilesScope,
  PathStyle,
  ScopedFileOperation,
  WindowsPathRefusal,
} from './files-scope.ts'

export { filesFacility } from './facilities/files.ts'
export { nameGlob } from './facilities/file-search.ts'
export type {
  ContentCheckedChanges,
  ExpectedContent,
  FileBatchOutcome,
  FileBatchRecognition,
  FileBatchRef,
  FileContent,
  FileBatchCondition,
  FileBatchEntry,
  FileContentConflict,
  FileDigest,
  FileEntry,
  FileIdentity,
  FileInformation,
  FileKeptRef,
  FileSetAside,
  FileSetAsideAt,
  FileSetAsideFull,
  FileSetAsideRoom,
  FileRequest,
  FileSystemFacility,
  FileTarget,
  FileUnsettled,
  FileVersion,
  FileWriteResult,
  HandleGeneration,
  KeptFile,
  ObjectToken,
} from './facilities/files.ts'
export type {
  FileSearchEnd,
  FileSearchHit,
  FileSearchPattern,
  FileSearchPosition,
  FileSearchRejection,
  FileSearchRequest,
  FileSkipReason,
  FileSkips,
} from './facilities/file-search.ts'
export type { TextOfFile, TextOfFileAnswer } from './facilities/text-of-file.ts'

export { commandFacility } from './facilities/command.ts'
export type {
  BetweenSegments,
  CommandFacility,
  CommandOutcome,
  ConfinementReport,
  DeniedAct,
  CommandRetention,
  CommandRetentionOperation,
  Containment,
  OutputChunk,
  OutputCount,
  OutputPolicy,
  OutputSummary,
  ProcessHandle,
  ResidueReport,
  ResidueStopReason,
  RetainedOutput,
  RetainedOutputFrom,
  RetainedProcessInformation,
  RetainedProcessRef,
  RetainedStreamTail,
} from './facilities/command.ts'

export { terminalFacility } from './facilities/terminal.ts'
export type {
  AttachedTerminal,
  TerminalFacility,
  TerminalInformation,
  TerminalRef,
  TerminalRetention,
  TerminalRetentionOperation,
} from './facilities/terminal.ts'

export { imagePointOnScreen, screenFacility, screenPointOnDesktop } from './facilities/screen.ts'
export type {
  ScreenFacility,
  ScreenFrame,
  ScreenId,
  ScreenInfo,
  ScreenPoint,
  ScreenRegion,
  ScreenSize,
} from './facilities/screen.ts'

export { isProgramEntry, isProgramFailureName, programFacility } from './facilities/program.ts'
export type {
  ProgramAnswer,
  ProgramCall,
  ProgramDeterminism,
  ProgramFacility,
  ProgramLimitName,
  ProgramLimits,
  ProgramOutcome,
  ProgramRun,
  ProgramRunRequest,
} from './facilities/program.ts'

export { GuestCallEnded, GuestFunction } from './facilities/guest-modules.ts'
export type {
  GuestCallOptions,
  GuestData,
  GuestHandle,
  GuestLimits,
  GuestLoaded,
  GuestModules,
  GuestOutcome,
  GuestReadiness,
  GuestUnit,
  GuestValue,
  HostBridge,
} from './facilities/guest-modules.ts'

export { createRecoveryAccess } from './ports.ts'
export type {
  FacilityGuard,
  ManagedResource,
  ReachAnswer,
  ReachOpen,
  ReachQuestion,
  RecoveryAccess,
  RecoveryAuthority,
  ResourceLedger,
  RetainedProcessLedger,
  RetainedTerminalLedger,
  ScopeTerminalRetention,
} from './ports.ts'

export type {
  AcquisitionInspection,
  AcquisitionQuery,
  AcquisitionState,
  Acquired,
  AllocationCleanup,
  AllocationFailed,
  LookupUnknown,
  OpenedDestination,
  OriginalAcquisition,
  OriginalInspection,
  RecoveryInspection,
  UnknownAcquisition,
  EnvironmentAdoption,
  EnvironmentLease,
  FacilitySet,
  InstanceIdentity,
  LeaseInvalidation,
  LeaseRelease,
  Pending,
  Placement,
  ProviderIdentity,
  RegistryInvalidationReason,
  RejectReason,
  Rejected,
} from './lease.ts'

export type {
  AcquireInput,
  AcquisitionListing,
  AcquisitionSettlement,
  EnvironmentAction,
  EnvironmentAuthority,
  EnvironmentDescription,
  EnvironmentProvider,
  ProviderAcquisitionStatus,
  ProviderQuota,
  QuotaAnswer,
  ExecutionEnvironment,
  OwnedRecovery,
  PlacementInput,
  PlatformFacts,
  ProviderAcquireInput,
  ProviderAcquisition,
  ProviderFacts,
  ProviderRegistrations,
  RecoveryListing,
  ResourceRecovery,
  ResourcesRecovery,
  Retirement,
  UnsupportedRecovery,
} from './environment.ts'

export { environmentNeedAdoption, environmentNeedSchema } from './need-declaration.ts'
export type { EnvironmentNeedDeclaration } from './need-declaration.ts'
export { environmentNeedSchemaRef } from './need-schema-ref.ts'
export type { EnvironmentNeedProjection } from './need-schema-ref.ts'

export { executionHostFactsBlock, executionPlacementBlock } from './blocks.ts'
export type {
  ExecutionHostFactsValue,
  ExecutionPlacementEntry,
  ExecutionPlacementValue,
} from './blocks.ts'

export { judgeRequirement, matchProviders } from './judge.ts'
export type { ProviderCapabilities, ProviderMatch, RequirementRefusal } from './judge.ts'
export type { Issue as DecodeIssue } from './decode.ts'

export {
  resolvePlacementParamsSchema,
  acquireParamsSchema,
  inspectAcquisitionParamsSchema,
  inspectRecoveryAcquisitionParamsSchema,
  describeParamsSchema,
  observeRetainedParamsSchema,
  recoverOwnedParamsSchema,
  releaseScopeParamsSchema,
  recoverResourcesParamsSchema,
  registerFacilityParamsSchema,
  registerProviderParamsSchema,
  resolvePlacementResultSchema,
  acquireResultSchema,
  inspectAcquisitionResultSchema,
  inspectRecoveryAcquisitionResultSchema,
  describeResultSchema,
  observeRetainedResultSchema,
  recoverOwnedResultSchema,
  releaseScopeResultSchema,
  recoverResourcesResultSchema,
  operationSchemas,
  providerFactsSchema,
  managedResourceSchema,
  originalAcquisitionSchema,
} from './operation-schemas.ts'
export type { OperationSchema, OperationName } from './operation-schemas.ts'
export type { HostDate } from './blocks.ts'
