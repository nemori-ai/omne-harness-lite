import type { Plugin } from '@deepseek-ai/cordis'
import { OFFICIAL_PLUGIN_LOADERS } from './official-rows.ts'

export const RELEASE_PLUGIN_LOADERS = {
  ...OFFICIAL_PLUGIN_LOADERS,
  stubPlugin: () => import('./s0/stub-plugin.ts').then(m => m.createStubPlugin),
  agentAdoptionsRow: () => import('./rows/agent-adoptions/index.ts').then(m => m.agentAdoptionsRow),
  agentLoopsRow: () => import('./rows/agent-loops/index.ts').then(m => m.agentLoopsRow),
  adoptionSourcesRow: () =>
    import('./rows/adoption-sources/index.ts').then(m => m.adoptionSourcesRow),
  authorization: () => import('./rows/authorization/row.ts').then(m => m.authorization),
  identityRow: () => import('./rows/identity/index.ts').then(m => m.identityRow),
  dynamisRow: () => import('./rows/dynamis/index.ts').then(m => m.dynamisRow),
  assetCategoriesRow: () =>
    import('./rows/asset-categories/index.ts').then(m => m.assetCategoriesRow),
  sessionInputSourcesRow: () =>
    import('./rows/session-input-sources/index.ts').then(m => m.sessionInputSourcesRow),
  actionReviewerRow: () => import('./rows/action-reviewer/index.ts').then(m => m.actionReviewerRow),
  sessionBeforeIntakeRow: () =>
    import('./rows/session-before-intake/index.ts').then(m => m.sessionBeforeIntakeRow),
  sessionHistoryIndexRow: () =>
    import('./rows/session-history-index/index.ts').then(m => m.sessionHistoryIndexRow),
  sessionHistoryMeaningRow: () =>
    import('./rows/session-history-meaning/index.ts').then(m => m.sessionHistoryMeaningRow),
  sessionSearchRow: () => import('./rows/session-search/index.ts').then(m => m.sessionSearchRow),
  runtimeContextTenantScopeRow: () =>
    import('./rows/runtime-context-tenant-scope/index.ts').then(
      m => m.runtimeContextTenantScopeRow,
    ),
  calendarNotificationRow: () =>
    import('./rows/calendar-notification/index.ts').then(m => m.calendarNotificationRow),
  scheduleNotificationRow: () =>
    import('./rows/schedule-notification/index.ts').then(m => m.scheduleNotificationRow),
  dispatchNotificationRow: () =>
    import('./rows/dispatch-notification/index.ts').then(m => m.dispatchNotificationRow),
  canvasNotificationRow: () =>
    import('./rows/canvas-notification/index.ts').then(m => m.canvasNotificationRow),
  mcpNotificationRow: () =>
    import('./rows/mcp-notification/index.ts').then(m => m.mcpNotificationRow),
  usageRow: () => import('./rows/usage/index.ts').then(m => m.usageRow),
  usageAdaptersRow: () => import('./rows/usage/index.ts').then(m => m.usageAdaptersRow),
  usageAccessRow: () => import('./rows/usage-access/index.ts').then(m => m.usageAccessRow),
  pageBundleAccessRow: () =>
    import('./rows/page-bundle-access/index.ts').then(m => m.pageBundleAccessRow),
  pluginAccessRow: () => import('./rows/plugin-access/index.ts').then(m => m.pluginAccessRow),
  pluginHostRow: () => import('./rows/plugin-host/index.ts').then(m => m.pluginHostRow),
  pluginNotificationRow: () =>
    import('./rows/plugin-notification/index.ts').then(m => m.pluginNotificationRow),
  pluginOutboundRow: () => import('./rows/plugin-outbound/index.ts').then(m => m.pluginOutboundRow),
  pluginServerRow: () => import('./rows/plugin-server/index.ts').then(m => m.pluginServerRow),
  pluginStorageRow: () => import('./rows/plugin-storage/index.ts').then(m => m.pluginStorageRow),
  sessionIntakeBudgetRow: () =>
    import('./rows/session-intake-budget/index.ts').then(m => m.sessionIntakeBudgetRow),
  sessionHandoffsRow: () =>
    import('./rows/session-handoffs/index.ts').then(m => m.sessionHandoffsRow),
  workspaceOutsideFilesRow: () =>
    import('./rows/workspace-outside-files/index.ts').then(m => m.workspaceOutsideFilesRow),
  tenantAssetsRow: () => import('./rows/tenant-assets/index.ts').then(m => m.tenantAssetsRow),
  governanceRow: () => import('./rows/governance/index.ts').then(m => m.governanceRow),
  calendarRow: () => import('./rows/calendar/index.ts').then(m => m.calendarRow),
  scheduleRow: () => import('./rows/schedule/index.ts').then(m => m.scheduleRow),
  notificationRow: () => import('./rows/notification/index.ts').then(m => m.notificationRow),
  canvasRow: () => import('./rows/canvas/index.ts').then(m => m.canvasRow),
  sessionCanvasRow: () => import('./rows/session-canvas/index.ts').then(m => m.sessionCanvasRow),
  mediaCanvasRow: () => import('./rows/media-canvas/index.ts').then(m => m.mediaCanvasRow),
  drbRow: () => import('./rows/drb/index.ts').then(m => m.drbRow),
  drbSessionRow: () => import('./rows/drb-session/index.ts').then(m => m.drbSessionRow),
  drbNotificationRow: () =>
    import('./rows/drb-notification/index.ts').then(m => m.drbNotificationRow),
  drbResourcesRow: () => import('./rows/drb-resources/index.ts').then(m => m.drbResourcesRow),
  drbAccessRow: () => import('./rows/drb-access/index.ts').then(m => m.drbAccessRow),
  liveRow: () => import('./rows/live/index.ts').then(m => m.liveRow),
  liveAccessRow: () => import('./rows/live-access/index.ts').then(m => m.liveAccessRow),
  mediaStorageSqlRow: () =>
    import('./rows/media-storage-sql/index.ts').then(m => m.mediaStorageSqlRow),
  mcpStorageSqlRow: () => import('./rows/mcp-storage-sql/index.ts').then(m => m.mcpStorageSqlRow),
  mediaImageRow: () => import('./rows/media-image/index.ts').then(m => m.mediaImageRow),
  mediaRow: () => import('./rows/media/index.ts').then(m => m.mediaRow),
  mediaStorageLocalRow: () =>
    import('./rows/media-storage-local/index.ts').then(m => m.mediaStorageLocalRow),
  mediaSweepRow: () => import('./rows/media-sweep/index.ts').then(m => m.mediaSweepRow),
  workUnitRow: () => import('./rows/work-unit/index.ts').then(m => m.workUnitRow),
  mediaIntakeRow: () => import('./rows/media-intake/index.ts').then(m => m.mediaIntakeRow),
  mediaModelSourceRow: () =>
    import('./rows/media-model-source/index.ts').then(m => m.mediaModelSourceRow),
  mediaModelStoreRow: () =>
    import('./rows/media-model-store/index.ts').then(m => m.mediaModelStoreRow),
  mediaToolStoreRow: () =>
    import('./rows/media-tool-store/index.ts').then(m => m.mediaToolStoreRow),
  mediaConvertersRow: () =>
    import('./rows/media-converters/index.ts').then(m => m.mediaConvertersRow),
  mediaEngineTranscribeRow: () =>
    import('./rows/media-engine-transcribe/index.ts').then(m => m.mediaEngineTranscribeRow),
  mediaEnginePdfRow: () =>
    import('./rows/media-engine-pdf/index.ts').then(m => m.mediaEnginePdfRow),
  dispatchRow: () => import('./rows/dispatch/index.ts').then(m => m.dispatchRow),
  dispatchSessionRow: () =>
    import('./rows/dispatch-session/index.ts').then(m => m.dispatchSessionRow),
  dispatchToolRow: () => import('./rows/dispatch-tool/index.ts').then(m => m.dispatchToolRow),
  modelToolsRow: () => import('./rows/model-tools/index.ts').then(m => m.modelToolsRow),
  modelToolsSessionRow: () =>
    import('./rows/model-tools-session/index.ts').then(m => m.modelToolsSessionRow),
  toolOutcomesSessionRow: () =>
    import('./rows/tool-outcomes-session/index.ts').then(m => m.toolOutcomesSessionRow),
  notificationSessionRow: () =>
    import('./rows/notification-session/index.ts').then(m => m.notificationSessionRow),
  scheduleSessionRow: () =>
    import('./rows/schedule-session/index.ts').then(m => m.scheduleSessionRow),
  sessionOthersChangedRow: () =>
    import('./rows/session-others-changed/index.ts').then(m => m.sessionOthersChangedRow),
  systemExtensionsRow: () =>
    import('./rows/system-extensions/index.ts').then(m => m.systemExtensionsRow),
  workspaceRow: () => import('./rows/workspace/index.ts').then(m => m.workspaceRow),
  workspaceCopiesRow: () =>
    import('./rows/workspace-copies/index.ts').then(m => m.workspaceCopiesRow),
  serverEntryRow: () => import('./rows/server-entry/index.ts').then(m => m.serverEntryRow),
  identityAccessRow: () => import('./rows/identity-access/index.ts').then(m => m.identityAccessRow),
  storageRow: () => import('./rows/storage/index.ts').then(m => m.storageRow),
  serviceStorageRow: () => import('./rows/storage/service.ts').then(m => m.serviceStorageRow),
  sessionStorageRow: () => import('./rows/session-storage/index.ts').then(m => m.sessionStorageRow),
  agentModelSelectionRow: () =>
    import('./rows/agent-model-selection/index.ts').then(m => m.agentModelSelectionRow),
  agentCardsRow: () => import('./rows/agent-cards/index.ts').then(m => m.agentCardsRow),
  modelInstancesRow: () => import('./rows/model-instances/index.ts').then(m => m.modelInstancesRow),
  modelProfilesRow: () => import('./rows/model-profiles/index.ts').then(m => m.modelProfilesRow),
  modelRequestPreparationRow: () =>
    import('./rows/model-request-preparation/index.ts').then(m => m.modelRequestPreparationRow),
  modelCredentialRow: () =>
    import('./rows/model-credential/index.ts').then(m => m.modelCredentialRow),
  secretCustodyRow: () => import('./rows/secret-custody/index.ts').then(m => m.secretCustodyRow),
  settingsRow: () => import('./rows/settings/index.ts').then(m => m.settingsRow),
  modelRecordsRow: () => import('./rows/model-records/index.ts').then(m => m.modelRecordsRow),
  modelHostRow: () => import('./rows/model-host/index.ts').then(m => m.modelHostRow),
  sessionProviderRow: () =>
    import('./rows/session-provider/index.ts').then(m => m.sessionProviderRow),
  sessionAd06Row: () => import('./rows/session-ad06/index.ts').then(m => m.sessionAd06Row),
  sessionAd09Row: () => import('./rows/session-ad09/index.ts').then(m => m.sessionAd09Row),
  sessionAd10Row: () => import('./rows/session-ad10/index.ts').then(m => m.sessionAd10Row),
  sessionAd12Row: () => import('./rows/session-ad12/index.ts').then(m => m.sessionAd12Row),
  sessionAd14Row: () => import('./rows/session-ad14/index.ts').then(m => m.sessionAd14Row),
  sessionCallControlRow: () =>
    import('./rows/session-call-control/index.ts').then(m => m.sessionCallControlRow),
  sessionScopeReleaseRow: () =>
    import('./rows/session-ad15/index.ts').then(m => m.sessionScopeReleaseRow),
  sessionObservationRow: () =>
    import('./rows/session-observation/index.ts').then(m => m.sessionObservationRow),
  sessionAccessRow: () => import('./rows/session-access/index.ts').then(m => m.sessionAccessRow),
  assetsAccessRow: () => import('./rows/assets-access/index.ts').then(m => m.assetsAccessRow),
  humanInterventionAccessRow: () =>
    import('./rows/human-intervention-access/index.ts').then(m => m.humanInterventionAccessRow),
  sessionDiagnosticsAccessRow: () =>
    import('./rows/session-diagnostics-access/index.ts').then(m => m.sessionDiagnosticsAccessRow),
  slashCommandAccessRow: () =>
    import('./rows/slash-command-access/index.ts').then(m => m.slashCommandAccessRow),
  calendarAccessRow: () => import('./rows/calendar-access/index.ts').then(m => m.calendarAccessRow),
  modelAccessRow: () => import('./rows/model-access/index.ts').then(m => m.modelAccessRow),
  scheduleAccessRow: () => import('./rows/schedule-access/index.ts').then(m => m.scheduleAccessRow),
  notificationAccessRow: () =>
    import('./rows/notification-access/index.ts').then(m => m.notificationAccessRow),
  canvasAccessRow: () => import('./rows/canvas-access/index.ts').then(m => m.canvasAccessRow),
  browserAccessRow: () => import('./rows/browser/access.ts').then(m => m.browserAccessRow),
  computerAccessRow: () => import('./rows/computer/access.ts').then(m => m.computerAccessRow),
  agentAccessRow: () => import('./rows/agent-access/index.ts').then(m => m.agentAccessRow),
  interfaceAccessRow: () =>
    import('./rows/interface-access/index.ts').then(m => m.interfaceAccessRow),
  mediaAccessRow: () => import('./rows/media-access/index.ts').then(m => m.mediaAccessRow),
  workspaceAccessRow: () =>
    import('./rows/workspace-access/index.ts').then(m => m.workspaceAccessRow),
  toolAccessRow: () => import('./rows/tool-access/index.ts').then(m => m.toolAccessRow),
  agentJournalRow: () => import('./rows/agent-journal/index.ts').then(m => m.agentJournalRow),
  agentInstancesRow: () => import('./rows/agent-instances/index.ts').then(m => m.agentInstancesRow),
  runtimeContextRow: () => import('./rows/runtime-context/index.ts').then(m => m.runtimeContextRow),
  skillsRow: () => import('./rows/skills/index.ts').then(m => m.skillsRow),
  skillCommandSourceRow: () =>
    import('./rows/skill-command-source/index.ts').then(m => m.skillCommandSourceRow),
  promptCommandSourceRow: () =>
    import('./rows/prompt-command-source/index.ts').then(m => m.promptCommandSourceRow),
  slashCommandRow: () => import('./rows/slash-command/index.ts').then(m => m.slashCommandRow),
  toolEntrySourcesRow: () =>
    import('./rows/tool-entry-sources/index.ts').then(m => m.toolEntrySourcesRow),
  mcpRow: () => import('./rows/mcp/index.ts').then(m => m.mcpRow),
  mcpAccessRow: () => import('./rows/mcp-access/index.ts').then(m => m.mcpAccessRow),
  toolBindingsRow: () => import('./rows/tool-bindings/index.ts').then(m => m.toolBindingsRow),
  toolHostRow: () => import('./rows/tool-host/index.ts').then(m => m.toolHostRow),
  toolResidencyRow: () => import('./rows/tool-residency/index.ts').then(m => m.toolResidencyRow),
  toolBodySweepRow: () => import('./rows/tool-body-sweep/index.ts').then(m => m.toolBodySweepRow),
  toolEnvironmentsRow: () =>
    import('./rows/tool-runtime/index.ts').then(m => m.toolEnvironmentsRow),
  toolExecutorRow: () => import('./rows/tool-runtime/index.ts').then(m => m.toolExecutorRow),
  toolInstancesRow: () => import('./rows/tool-runtime/index.ts').then(m => m.toolInstancesRow),
  toolRecordsRow: () => import('./rows/tool-runtime/index.ts').then(m => m.toolRecordsRow),
  toolRuntimeRow: () => import('./rows/tool-runtime/index.ts').then(m => m.toolRuntimeRow),
  executionCommandRow: () =>
    import('./rows/execution-environment/index.ts').then(m => m.executionCommandRow),
  executionEnvironmentRow: () =>
    import('./rows/execution-environment/index.ts').then(m => m.executionEnvironmentRow),
  executionFilesRow: () =>
    import('./rows/execution-environment/index.ts').then(m => m.executionFilesRow),
  executionSandboxRow: () =>
    import('./rows/execution-sandbox/index.ts').then(m => m.executionSandboxRow),
  executionProgramRow: () =>
    import('./rows/execution-environment/index.ts').then(m => m.executionProgramRow),
  requestContextRow: () => import('./rows/request-context/index.ts').then(m => m.requestContextRow),
  agentContextRow: () => import('./rows/agent-context/index.ts').then(m => m.agentContextRow),
  contextCompactionRow: () =>
    import('./rows/context-compaction/default.ts').then(m => m.contextCompactionRow),
  loopExtensionRow: () => import('./rows/loop-extension/index.ts').then(m => m.loopExtensionRow),
  sessionAd02Row: () => import('./rows/session-ad02/index.ts').then(m => m.sessionAd02Row),
  sessionAd03Row: () => import('./rows/session-ad03/index.ts').then(m => m.sessionAd03Row),
  sessionAd04Row: () => import('./rows/session-ad04/index.ts').then(m => m.sessionAd04Row),
  sessionAd05Row: () => import('./rows/session-ad05/index.ts').then(m => m.sessionAd05Row),
  sessionHandoffRow: () => import('./rows/session-handoff/index.ts').then(m => m.sessionHandoffRow),
  sessionConditionsRow: () =>
    import('./rows/session-conditions/index.ts').then(m => m.sessionConditionsRow),
  agentHostRow: () => import('./rows/agent-host/release-row.ts').then(m => m.agentHostRow),
  modelTokenizersRow: () =>
    import('./rows/model-tokenizers/index.ts').then(m => m.modelTokenizersRow),
  webSearchRow: () => import('./rows/web-search/index.ts').then(m => m.webSearchRow),
} as const satisfies Readonly<Record<string, () => Promise<Plugin | unknown>>>

export const RELEASE_ALLOWLIST: readonly string[] = Object.freeze(
  Object.keys(RELEASE_PLUGIN_LOADERS),
)

export async function loadReleasePlugins(
  names: Iterable<string> = RELEASE_ALLOWLIST,
): Promise<Readonly<Record<string, unknown>>> {
  const unique = [...new Set(names)].filter(name => Object.hasOwn(RELEASE_PLUGIN_LOADERS, name))
  const loaded = await Promise.all(
    unique.map(async name => [
      name,
      await RELEASE_PLUGIN_LOADERS[name as keyof typeof RELEASE_PLUGIN_LOADERS](),
    ]),
  )
  return Object.fromEntries(loaded)
}
