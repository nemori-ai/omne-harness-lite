import type { JsonValue } from '@omne-harness/json-text'
import { DesktopDocumentRun } from './document-run.tsx'
import { isolatedPage, SAYS_ISOLATED_PAGE } from './isolated/isolated-page.tsx'
import { appLook } from './isolated/look.ts'
import { DesktopWebPreview } from './web-preview.tsx'
import { bridgeSaveFile } from './save-file.ts'
import type { Plugin } from '@deepseek-ai/cordis'
import * as ui from '@omne-harness/ui-kit'
import { watchInkLook } from '@omne-harness/ui-kit'
import { GIVEN_ENTRIES } from './handed.ts'
import { handedReact } from './surface/handed-react.ts'
import '@omne-harness/agent-ui/agent-ui.css'
import {
  agentDefinitionChoicesKey,
  createAgentUiModule,
  sessionLoopViewKey,
} from '@omne-harness/agent-ui/cordis'
import '@omne-harness/assets-ui/assets-ui.css'
import {
  assetGovernanceKey,
  ASSETS_PAGE,
  assetsCategoryPage,
  assetsControl,
  generalValuesKey,
  assetsCreateForm,
  assetsPersonalSettings,
  createAssetReferenceUiModule,
  assetsHolding,
  assetsPageTarget,
  assetsUiModule,
} from '@omne-harness/assets-ui/cordis'
import '@omne-harness/browser-ui/browser-ui.css'
import { createBrowserUiModule } from '@omne-harness/browser-ui/cordis'
import '@omne-harness/calendar-ui/calendar-ui.css'
import { CALENDAR_PAGE_ID, calendarUiModule } from '@omne-harness/calendar-ui/cordis'
import '@omne-harness/canvas-ui/canvas-ui.css'
import {
  canvasElement,
  canvasIntake,
  canvasPicker,
  createCanvasUiModule,
} from '@omne-harness/canvas-ui/cordis'
import '@omne-harness/computer-ui/computer-ui.css'
import { createComputerUiModule } from '@omne-harness/computer-ui/cordis'
import {
  createDrbUiModule,
  drbAttachedKey,
  drbChoicesKey,
  drbTarget,
} from '@omne-harness/drb-ui/cordis'
import '@omne-harness/drb-ui/drb-ui.css'
import '@omne-harness/file-view-ui/file-view-ui.css'
import {
  createFileViewUiModule,
  databaseDrafts,
  fileViewerKey,
  type FileViewUiOptions,
} from '@omne-harness/file-view-ui/cordis'
import { createGoalUiModule } from '@omne-harness/goal-ui/cordis'
import '@omne-harness/goal-ui/goal-ui.css'
import { createImUiModule, imTarget } from '@omne-harness/im-ui/cordis'
import '@omne-harness/im-ui/im-ui.css'
import { createLongRunUiModule, longRunStandingKey } from '@omne-harness/long-run-ui/cordis'
import '@omne-harness/long-run-ui/long-run-ui.css'
import '@omne-harness/human-intervention-ui/human-intervention-ui.css'
import {
  createHumanInterventionUiModule,
  releaseDetail,
  sessionAsksKey,
  sessionsWaitingKey,
  type SessionTitles,
} from '@omne-harness/human-intervention-ui/cordis'
import {
  accountPreferencesKey,
  boundAccountsKey,
  identityUiModule,
} from '@omne-harness/identity-ui/cordis'
import '@omne-harness/identity-ui/identity-ui.css'
import {
  CALL_GRACE_MS,
  createLiveUiModule,
  liveCallFaceKey,
  SPEECH_EVERY_MS,
} from '@omne-harness/live-ui/cordis'
import '@omne-harness/live-ui/live-ui.css'
import { createMcpUiModule, MCP_CATEGORY } from '@omne-harness/mcp-ui/cordis'
import '@omne-harness/mcp-ui/mcp-ui.css'
import {
  createMediaUiModule,
  mediaFileSourcesKey,
  mediaPictureIntakeKey,
} from '@omne-harness/media-ui/cordis'
import '@omne-harness/media-ui/media-ui.css'
import '@omne-harness/model-ui/model-ui.css'
import {
  PROVIDER_CATEGORY,
  createModelUiModule,
  modelChoicesKey,
} from '@omne-harness/model-ui/cordis'
import {
  createNotificationUiModule,
  placeItems,
  notificationObjectPicker,
} from '@omne-harness/notification-ui/cordis'
import '@omne-harness/notification-ui/notification-ui.css'
import type { InspectionResult } from '@omne-harness/interface-protocol'
import { measureFramed, tryout, waitFor } from '@omne-harness/interface-ui'
import { createInterfaceUiModule } from '@omne-harness/interface-ui/cordis'
import { pluginOfFiber } from '@omne-harness/plugin-protocol'
import {
  asleepPluginsKey,
  createPluginUiModule,
  createPluginViewModule,
} from '@omne-harness/plugin-ui/cordis'
import '@omne-harness/plugin-ui/plugin-ui.css'
import type { ProtocolContract } from '@omne-harness/public-contract'
import '@omne-harness/schedule-ui/schedule-ui.css'
import {
  createScheduleUiModule,
  scheduleJobTarget,
  scheduleTarget,
} from '@omne-harness/schedule-ui/cordis'
import {
  conversationTarget,
  createSessionUiModule,
  sessionBlockRender,
  sessionNewChoices,
  sessionsCreatedKey,
  sessionVerbs,
  sessionCallDetail,
  sessionToolCall,
  sessionComposerAttachments,
  sessionComposerIntakeKey,
  sessionMentionOpen,
  sessionPointingKey,
  sessionComposerKey,
  sessionDock,
  sessionReadsSourceKey,
  sessionReadsUiModule,
  sessionModelChoiceKey,
  sessionPickerKey,
  sessionPreviewKey,
  sessionResourcesKey,
  sessionRunsEndedKey,
  sessionSaveHearingKey,
  sessionRunFailure,
  sessionSide,
  sessionDoingKey,
  sessionOpeningKey,
  sessionSideOpenerKey,
  sessionStatus,
} from '@omne-harness/session-ui/cordis'
import '@omne-harness/session-ui/session-ui.css'
import { sessionProtocol, type SessionProtocol } from '@omne-harness/session-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { HANDED_POINT, needProtocol, PORTS_POINT, serviceKey } from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { endObservePort, OBSERVE_METHODS, observePort } from './surface/observe-port.ts'
import { createComposer } from '@omne-harness/slash-command-contract'
import {
  createSlashCommandUiModule,
  slashCommandComposerKey,
} from '@omne-harness/slash-command-ui/cordis'
import { createToolUiModule, passedOnCall, toolCallMedia } from '@omne-harness/tool-ui/cordis'
import { storedLayouts } from '@omne-harness/usage-ui'
import { createUsageUiModule } from '@omne-harness/usage-ui/cordis'
import '@omne-harness/usage-ui/usage-ui.css'
import {
  createWorkspaceUiModule,
  WORKSPACE_FILES_ID,
  WORKSPACES_PAGE_ID,
  workspaceChangedFilesKey,
  workspaceChoicesKey,
  workspaceCopiesHereKey,
  workspaceFileOpenerKey,
} from '@omne-harness/workspace-ui/cordis'
import '@omne-harness/workspace-ui/workspace-ui.css'
import { PDF_DATA } from '../shared/pdf-data.ts'
import { pluginFilePath } from '../shared/plugin-path.ts'
import { answeredAllKept, type LeavingAnswer } from './all-kept.ts'
import { storedCanvasPreferences } from './canvas-preferences.ts'
import { playedParts } from './played-parts.ts'
import { storedFloor, whenDrawn, type PageFloor } from './shell/floor.ts'
import { lockedLife } from './shell/page-life.ts'
import { isolatedAt } from './isolated/frame.ts'
import type { ViewReading } from './shell/view.ts'
import { domainProtocols } from '../shared/protocols.ts'
import {
  COMPARED_VIEWS_KEY,
  FILE_VIEWS_KEY,
  LOOK_KEY,
  NEW_SESSION_AGENT_KEY,
  PLACES_KEY,
  storedTenantTexts,
  storedText,
  type TenantTexts,
} from './shell/tenant-text.ts'
import { hostScreen } from './screen-source.ts'
import { hostShot, hostView } from './view-source.ts'

export const USAGE_REFRESH_MS = 60_000

type SessionLister = Pick<ClientOf<SessionProtocol>, 'list-sessions'>

const FILE_DRAFTS_DATABASE = 'omne-file-drafts'
const MESSAGE_DRAFTS_DATABASE = 'omne-message-drafts'

const bridge = () => (typeof window === 'undefined' ? undefined : window.omneDesktop)

const isKeeping = (viewing: boolean): boolean => !viewing && typeof indexedDB !== 'undefined'

function fileViewHost(
  store: PageOptions['store'],
  viewing: boolean,
  leaving: LeavingAnswer,
): FileViewUiOptions {
  const { printPreview, webPreview } = bridge() ?? {}
  return {
    pdfData: PDF_DATA,
    asleep: asleepPluginsKey,
    picks: storedText(store, FILE_VIEWS_KEY),
    comparePicks: storedText(store, COMPARED_VIEWS_KEY),
    addressOf: playedParts.addressOf,
    ...(isKeeping(viewing) ? { drafts: databaseDrafts(indexedDB, FILE_DRAFTS_DATABASE) } : {}),
    ...leaving,
    ...(webPreview ? { runDocument: props => <DesktopDocumentRun {...props} /> } : {}),
    ...(printPreview ? { printDocument: printPreview } : {}),
  }
}
function directoryPicker() {
  const place = typeof window === 'undefined' ? undefined : window.omneDesktop?.place
  return place === undefined ? {} : { pickDirectory: place.pickDirectory }
}

function filePaths() {
  const place = bridge()?.place
  return place === undefined ? {} : { pathOf: (file: File) => place.pathOf(file) }
}

function saving() {
  const save = bridge()?.save
  return save ? { saveFile: bridgeSaveFile(save) } : {}
}
export function sessionTitlesOf(client: SessionLister): SessionTitles {
  return {
    read: async (tenant, sessions) => {
      const wanted = new Set(sessions)
      const found = new Map<string, string | null>()
      let cursor: string | null = null
      do {
        const answer = await client['list-sessions']({ tenant, cursor })
        if (answer.outcome !== 'succeeded') break
        for (const item of answer.body.sessions)
          if (wanted.has(item.session)) found.set(item.session, item.title)
        cursor = answer.body.next
      } while (cursor !== null && found.size < wanted.size)
      return found
    },
  }
}

const sessionTitlesKey = serviceKey<SessionTitles>('desktop.session-titles')

const observePortModule = defineUiModule({
  name: 'desktop-observe-port',
  needs: {},
  apply(shell) {
    return shell.putItem(
      { point: PORTS_POINT, key: 'observe' },
      {
        make: () => observePort(),
        methods: OBSERVE_METHODS,
        unmake: endObservePort,
        example: '{"port": "observe", "method": "watch", "input": {"point": "notes.board"}}',
      },
    ) as () => void
  },
})

const isolatedPageModule = defineUiModule({
  name: 'desktop-isolated-page',
  needs: {},
  apply(shell) {
    return shell.putItem(
      { point: HANDED_POINT, key: 'ui.IsolatedPage' },
      {
        value: isolatedPage(appLook(document, watchInkLook)),
        kind: 'part',
        says: SAYS_ISOLATED_PAGE,
      },
    ) as () => void
  },
})

const sessionTitlesModule = defineUiModule({
  name: 'desktop-session-titles',
  needs: { session: needProtocol<ClientOf<SessionProtocol>>(sessionProtocol) },
  apply(_shell, { session }, provide) {
    provide(sessionTitlesKey, sessionTitlesOf(session))
  },
})

export type Assembly = Readonly<{
  protocols: readonly ProtocolContract[]
  modules: readonly Plugin.Object[]
  /** The floor of this page: the loader asks it, and the page hears from it when everything has an outcome. */
  floor: PageFloor
  reading: ViewReading
}>

export type PageOptions = Readonly<{
  /** Where the page keeps what it remembers on this device. */
  store: () => Storage
  /** The look to wear, where the page is not to remember a person's choice. */
  looks?: TenantTexts
  /** A page drawn only to be looked at: it tells the server nothing of itself and takes no requests to draw. */
  viewing: boolean
}>

/** Whether the page has put its own interface where the line it boots with stood. */
export const STANDING_TARGETS = {
  calendar: () => ({ page: CALENDAR_PAGE_ID, name: '去日历' }),
  drb: (ref: string) => ({ ...drbTarget(ref), name: '去那份 DRB' }),
  extension: (ref: string) => ({ page: ASSETS_PAGE, subject: ref, name: '去资产' }),
  im: (ref: string) => ({ ...imTarget(ref), name: '去看那段往来' }),
  job: (ref: string) => ({ ...scheduleJobTarget(ref), name: '去那次执行' }),
  schedule: (ref: string) => ({ ...scheduleTarget(ref), name: '去那份日程' }),
  session: (ref: string) => ({ ...conversationTarget(ref), name: '去那个会话' }),
} as const

const DRB_PLACES = {
  workspace: () => ({ page: WORKSPACES_PAGE_ID }),
  'mcp.endpoint': (name: string) => assetsPageTarget(MCP_CATEGORY, name),
  asset: (ref: string) => ({ page: ASSETS_PAGE, subject: ref }),
  schedule: scheduleTarget,
} as const

const WEB_SEARCH_CONTROL = {
  id: 'web-settings-ui',
  category: 'web-search',
  defaultName: 'Exa',
  matches: isWebSearchConfigurationSchema,
  labels: {
    subject: '搜索引擎',
    placeholder: '选择搜索引擎',
    default: '官方 Exa（默认）',
    missing: '原选择不在当前列表',
    stale: '搜索引擎列表暂时读不出，保留上次结果与原选择。',
    unavailable: '原选择已不可用，尚未改选其他搜索引擎。',
  },
}

function pageDrawn(): boolean {
  const root = document.getElementById('root')
  return root !== null && root.childElementCount > 0 && root.querySelector('.booting') === null
}

const guestCode = () => ({
  given: { React: handedReact, ui },
  entries: GIVEN_ENTRIES,
  load: (name: string, version: string, path: string) =>
    import(/* @vite-ignore */ pluginFilePath(name, version, path)),
  files: (name: string, version: string) => pluginFilePath(name, version, ''),
})

function loadEveryFrame(): void {
  for (const frame of document.querySelectorAll<HTMLIFrameElement>('iframe[loading="lazy"]'))
    frame.loading = 'eager'
}

export function pageAssembly(options: PageOptions): Assembly {
  const floor = storedFloor(options.store, whenDrawn(pageDrawn), lockedLife(navigator.locks))
  const view = hostView()
  return {
    protocols: domainProtocols,
    floor,
    reading: {
      waitFor: (until, signal) => waitFor(document, until, signal),
      drawn: (part, page, signal) => {
        loadEveryFrame()
        const asked = { ...(part === undefined ? {} : { part }), page }
        return measureFramed(document, asked, isolatedAt, signal)
      },
      act: (steps, options) => {
        loadEveryFrame()
        return tryout(document, steps, { ...options, framed: isolatedAt })
      },
    },
    modules: pageModules(options, floor, view),
  }
}

const BESIDE = { releaseDetail, sessionSide, sideOpener: sessionSideOpenerKey }

function inspectionModule(view: ReturnType<typeof hostView>) {
  return createInterfaceUiModule({
    draw: async ({ page, subject, mode, part, until, steps }, signal, tenant) =>
      (await view(
        {
          tenant,
          page,
          ...(subject === undefined ? {} : { subject }),
          ...mode,
          ...(part === undefined ? {} : { part }),
          ...(until === undefined ? {} : { until }),
          ...(steps === undefined ? {} : { steps }),
        },
        signal,
      )) as InspectionResult,
    see: {
      root: () => document,
      page: () =>
        document.querySelector('section[data-page]:not([hidden])')?.getAttribute('data-page') ??
        null,
      capture: hostShot(),
      framed: isolatedAt,
    },
  })
}

const BESIDE_SESSION = {
  side: sessionSide,
  attached: sessionResourcesKey,
  place: sessionPreviewKey,
  surfaces: sessionPreviewKey,
  preferences: accountPreferencesKey,
  viewer: fileViewerKey,
  hearing: sessionSaveHearingKey,
  pointing: sessionPointingKey,
  mentionOpen: sessionMentionOpen,
  sideOpener: sessionSideOpenerKey,
  doing: sessionDoingKey,
  opening: sessionOpeningKey,
  toolCall: sessionToolCall,
  titles: sessionTitlesKey,
}

const LONG_RUN = {
  sessionSide,
  sessionVerbs,
  newChoices: sessionNewChoices,
  sessionsCreated: sessionsCreatedKey,
  sideOpener: sessionSideOpenerKey,
  asks: sessionAsksKey,
}

const IM = {
  account: (name: string) => assetsPageTarget('im-account', name),
  conversation: conversationTarget,
  releaseDetail,
  bindings: boundAccountsKey,
  workspaces: workspaceChoicesKey,
  permissions: assetGovernanceKey,
}

function pageModules(
  { store, looks, viewing }: PageOptions,
  floor: Assembly['floor'],
  view: ReturnType<typeof hostView>,
): Assembly['modules'] {
  const leaving = bridge() === undefined ? {} : { leaving: answeredAllKept() }
  return [
    identityUiModule,
    createSessionUiModule({
      webPreview: props => <DesktopWebPreview {...props} />,
      fileSources: mediaFileSourcesKey,
      fileViewer: fileViewerKey,
      modelChoices: modelChoicesKey,
      workspaceChoices: workspaceChoicesKey,
      toldFiles: workspaceFileOpenerKey,
      changedFiles: workspaceChangedFilesKey,
      copies: workspaceCopiesHereKey,
      sideStanding: longRunStandingKey,
      placeTab: WORKSPACE_FILES_ID,
      definitionChoices: agentDefinitionChoicesKey,
      generalSettings: generalValuesKey,
      definitionPicks: storedTenantTexts(store, NEW_SESSION_AGENT_KEY),
      placeTexts: storedTenantTexts(store, PLACES_KEY),
      ...directoryPicker(),
      drbChoices: drbChoicesKey,
      attachedPlaces: drbAttachedKey,
      drbPlace: drbTarget,
      blockReads: sessionReadsSourceKey,
      canvasElement,
      canvasPicker,
      composerAssistant: slashCommandComposerKey,
      pictureIntake: mediaPictureIntakeKey,
      sessionLoop: sessionLoopViewKey,
      callFace: liveCallFaceKey,
      passedOnCall,
      personalSettings: assetsPersonalSettings,
      preferences: accountPreferencesKey,
      sessionsWaiting: sessionsWaitingKey,
      passages: 'session.passages',
      ...(isKeeping(viewing) ? { drafts: databaseDrafts(indexedDB, MESSAGE_DRAFTS_DATABASE) } : {}),
      ...leaving,
    }),
    createAgentUiModule(),
    createSlashCommandUiModule({
      composer: createComposer,
      writer: sessionComposerKey,
      preferences: accountPreferencesKey,
    }),
    observePortModule,
    isolatedPageModule,
    sessionTitlesModule,
    createHumanInterventionUiModule({
      sessionDock,
      sessionTitles: sessionTitlesKey,
      runsEnded: sessionRunsEndedKey,
      placeItems,
      conversation: conversationTarget,
    }),
    createGoalUiModule({ sessionSide, conversation: conversationTarget }),
    createLongRunUiModule(LONG_RUN),
    createImUiModule(IM),
    createBrowserUiModule(BESIDE),
    createComputerUiModule({ settingControl: assetsControl, ...BESIDE }),
    createLiveUiModule({ graceMs: CALL_GRACE_MS, speechEveryMs: SPEECH_EVERY_MS }),
    createNotificationUiModule({
      sessions: sessionPickerKey,
      sessionTitles: sessionTitlesKey,
      targets: STANDING_TARGETS,
    }),
    createScheduleUiModule({
      releaseDetail,
      conversation: conversationTarget,
      sessionStatus,
      sessionTitles: sessionTitlesKey,
      objectPickers: notificationObjectPicker,
      drbPlace: drbTarget,
    }),
    calendarUiModule,
    assetsUiModule,
    createMcpUiModule({
      page: assetsCategoryPage,
      governance: assetGovernanceKey,
      createForm: assetsCreateForm,
    }),
    createPluginViewModule({
      page: assetsCategoryPage,
      governance: assetGovernanceKey,
      target: assetsPageTarget,
    }),
    createAssetReferenceUiModule(WEB_SEARCH_CONTROL),
    createToolUiModule({
      callDetail: sessionCallDetail,
      toolCall: sessionToolCall,
      places: sessionResourcesKey,
    }),
    createModelUiModule({
      runFailure: sessionRunFailure,
      providers: assetsPageTarget(PROVIDER_CATEGORY),
      holding: assetsHolding,
      assets: assetGovernanceKey,
      modelChoice: sessionModelChoiceKey,
    }),
    createWorkspaceUiModule({ files: BESIDE_SESSION, store }),
    createDrbUiModule({
      sessions: sessionPickerKey,
      objectPickers: notificationObjectPicker,
      conversation: conversationTarget,
      places: DRB_PLACES,
    }),
    createUsageUiModule({
      sessionSide,
      sessionStatus,
      store: storedLayouts(store),
      refreshMs: USAGE_REFRESH_MS,
    }),
    createFileViewUiModule({
      ...fileViewHost(store, viewing, leaving),
      settings: assetGovernanceKey,
    }),
    createMediaUiModule({
      screen: hostScreen(),
      ...saving(),
      composerAttachments: sessionComposerAttachments,
      block: sessionBlockRender,
      drafts: sessionComposerIntakeKey,
      pointing: sessionPointingKey,
      place: sessionPreviewKey,
      mentionOpen: sessionMentionOpen,
      ...filePaths(),
      holding: assetsHolding,
      assets: assetGovernanceKey,
      canvasElement,
      canvasIntake,
      callMedia: toolCallMedia,
      settingControl: assetsControl,
    }),
    sessionReadsUiModule,
    createCanvasUiModule({ preferences: storedCanvasPreferences(store) }),
    createPluginUiModule({
      floor,
      looks: looks ?? storedTenantTexts(store, LOOK_KEY),
      reports: !viewing,
      code: guestCode(),
      governance: assetGovernanceKey,
    }),
    ...(viewing ? [] : [inspectionModule(view)]),
  ]
}

/** The page a person uses: it remembers on this device and takes requests to draw. */
export const assembly = pageAssembly({ store: () => window.localStorage, viewing: false })

export const ownerName = (by: string): string => {
  const plugin = pluginOfFiber(by)
  return plugin === undefined ? `「${by}」` : `插件「${plugin}」`
}

const schemaField = (value: JsonValue | undefined, key: string): JsonValue | undefined =>
  value?.kind === 'object' ? value.entries.find(entry => entry.key === key)?.value : undefined

export function isWebSearchConfigurationSchema(schema: JsonValue): boolean {
  const title = schemaField(schema, 'title')
  const properties = schemaField(schema, 'properties')
  return (
    title?.kind === 'string' &&
    title.value === 'Web search configuration' &&
    ['asset', 'holding', 'holdingRef', 'tenant'].every(
      key => schemaField(properties, key)?.kind === 'object',
    )
  )
}
