export { acquisitionRef, originRef } from './identity.ts'
export type { Access, AcquisitionRef, OriginRef } from './identity.ts'

export { bindingKinds, bindingScope } from './binding.ts'
export type { BindingKind, EnvironmentBinding, EnvironmentContinuity } from './binding.ts'

export type { EnvironmentRequirement, IsolationClaim, IsolationClaims } from './requirement.ts'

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

export {
  fileEffects,
  filesScopeKey,
  scopeRootOf,
  scopeRoots,
  segmentsBelow,
  windowsPathSegments,
  withinScope,
} from './files-scope.ts'
export type {
  FileEffect,
  FileRoots,
  FilesScope,
  ScopedFileOperation,
  WindowsPathRefusal,
} from './files-scope.ts'

export { filesFacility } from './facilities/files.ts'
export type {
  FileBatchOutcome,
  FileBatchRecognition,
  FileBatchRef,
  FileEntry,
  FileIdentity,
  FileInformation,
  FileRequest,
  FileSystemFacility,
  FileTarget,
  FileVersion,
  FileWriteResult,
  HandleGeneration,
  ObjectToken,
} from './facilities/files.ts'

export { commandFacility } from './facilities/command.ts'
export type {
  BetweenSegments,
  CommandFacility,
  CommandOutcome,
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

export {
  browserFacility,
  isSignInSubmit,
  PASSWORD_MASK,
  signInFieldOf,
} from './facilities/browser.ts'
export type {
  ActReport,
  BrowserDestination,
  BrowserIdentity,
  BrowserFacility,
  BrowserStep,
  BrowserTabId,
  BrowserTarget,
  ElementRef,
  FillValue,
  Matches,
  OutlineItem,
  PageBrief,
  PageChallenge,
  PageEvent,
  PageFrame,
  PageViewport,
  ReadPage,
  ScrollDirection,
  SignInFacts,
  SignInFieldName,
  StepOutcome,
  StepRefusal,
  TabHold,
  TabInfo,
} from './facilities/browser.ts'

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
