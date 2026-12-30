// 次序有约束：签发系统主体的模块排在 `principalIssuer` 之后；`toolReleaseRegistrant` 排在
// `toolContributionAuthority` 之前（两者共用一份按运行读取的发行快照）。
import type { EntryObjectModule } from '../types.ts'
import { agentClock } from './agent-clock.ts'
import { agentHostPrincipal } from './agent-host-principal.ts'
import { cursorSigning } from './cursor-signing.ts'
import { servedDefinitions } from './served-definitions.ts'
import { dispatchPrincipal } from './dispatch-principal.ts'
import { drbPrincipal } from './drb-principal.ts'
import { officialPrincipals } from './official-principals.ts'
import { mcpNotificationPrincipal } from './mcp-notification-principal.ts'
import { browserPrincipal } from './browser-principal.ts'
import { computerPrincipal } from './computer-principal.ts'
import { livePrincipal } from './live-principal.ts'
import { modelToolsPrincipal } from './model-tools-principal.ts'
import { toolOutcomesPrincipal } from './tool-outcomes-principal.ts'
import { notificationPrincipal } from './notification-principal.ts'
import { schedulePrincipal } from './schedule-principal.ts'
import { executionAuthorities, scopedRuntimeContextTrust } from './execution-wiring.ts'
import { identityClock } from './identity-clock.ts'
import { governanceInstallationPrincipals } from './governance-installation-principals.ts'
import { governanceDirectoryPrincipals } from './governance-directory-principals.ts'
import { modelHostAuthority, modelPublicationAuthority } from './model-authorities.ts'
import { modelClock } from './model-clock.ts'
import { principalIssuer, principalVerifier, sessionPrincipals } from './principals.ts'
import { requestContextTrust } from './request-context-trust.ts'
import { sessionClock } from './session-clock.ts'
import { searchRewordingPrincipals } from './search-rewording-principals.ts'
import { sessionModesPrincipals } from './session-modes-principals.ts'
import { sessionWorkPrincipals } from './session-work-principals.ts'
import { storageHost, storageSync } from './storage-host.ts'
import { toolContributionAuthority, toolReleaseRegistrant } from './tool-release.ts'
import { toolResidencyPrincipal } from './tool-residency-principal.ts'
import { tenantDomainScannerPrincipal } from './tenant-domain-scanner.ts'
import { tenantScopePrincipals } from './tenant-scope-principals.ts'
import { transcriptionPrincipals } from './transcription-principals.ts'
import { workspacePrincipal } from './workspace-principal.ts'
import { toolClock, toolPublicationAuthority } from './tool-runtime-objects.ts'

export const entryObjects: readonly EntryObjectModule[] = [
  principalVerifier,
  principalIssuer,
  governanceDirectoryPrincipals,
  governanceInstallationPrincipals,
  agentHostPrincipal,
  toolResidencyPrincipal,
  tenantDomainScannerPrincipal,
  dispatchPrincipal,
  officialPrincipals,
  schedulePrincipal,
  notificationPrincipal,
  modelToolsPrincipal,
  toolOutcomesPrincipal,
  workspacePrincipal,
  livePrincipal,
  browserPrincipal,
  computerPrincipal,
  drbPrincipal,
  mcpNotificationPrincipal,
  toolReleaseRegistrant,
  toolContributionAuthority,
  toolClock,
  toolPublicationAuthority,
  sessionPrincipals,
  sessionWorkPrincipals,
  sessionModesPrincipals,
  tenantScopePrincipals,
  transcriptionPrincipals,
  searchRewordingPrincipals,
  requestContextTrust,
  scopedRuntimeContextTrust,
  ...executionAuthorities,
  sessionClock,
  agentClock,
  identityClock,
  modelClock,
  modelPublicationAuthority,
  modelHostAuthority,
  storageHost,
  storageSync,
  cursorSigning,
  servedDefinitions,
]
