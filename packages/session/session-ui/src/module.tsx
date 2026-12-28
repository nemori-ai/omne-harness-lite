import type { ClientOf } from '@omne-harness/sdk/core'
import { sessionProtocol, type SessionProtocol } from '@omne-harness/session-protocol'
import {
  attachWhile,
  needPoint,
  type PointSink,
  needProtocol,
  serviceKey,
  type AttachedEntry,
  type ItemOf,
  type RenderPointSink,
  type ServiceKey,
} from '@omne-harness/shell-contract'
import {
  defineUiModule,
  type ShellService,
  type UiModuleDefinition,
} from '@omne-harness/shell-contract/cordis'
import { Fragment, type ReactNode } from 'react'
import {
  PreviewDoor,
  type FileSources,
  type FileViewer,
  type SessionPreview,
} from './model/preview-files.ts'
import type { WebPreviewProps } from './view/preview.tsx'
import type { InLine } from './model/waiting-words.ts'
import type { AttachedSource } from './model/attached-here.ts'
import { ArchiveStore, archivedStanding } from './model/archive.ts'
import { BlockReads, type BlockReadsSource, type ReadsPoint } from './model/block-reads.ts'
import { writeConversationSubject } from './model/conversation-subject.ts'
import {
  toolCallState,
  toolCallWhy,
  toolResultText,
  type BlockSource,
} from './model/conversation.ts'
import { GONE } from './model/say.ts'
import { readTenantText } from '@omne-harness/public-contract'
import { EntryFocus } from './model/entry-focus.ts'
import { SessionFigure } from './model/figure.ts'
import { HistorySearchStore } from './model/history-search.ts'
import { TitleSearchStore } from './model/title-search.ts'
import { BackgroundCallsStore } from './model/background-calls.ts'
import type { ComposerAssistant } from './model/composer-assistant.ts'
import { ComposerDraftStore, type ComposerDrafts } from './model/composer-drafts.ts'
import { DraftDesk, type DeviceDrafts } from './model/draft-desk.ts'
import type { SessionComposer } from './model/composer-handles.ts'
import {
  createModelChoiceAsk,
  ModelChoiceAskContext,
  type ModelChoiceAsk,
} from './model/model-choice-ask.ts'
import { ModelSelectionStore, type ModelChoiceSource } from './model/model-selection.ts'
import { partialJson } from './model/partial-json.ts'
import type { PictureIntake } from './model/pictures.ts'
import {
  ArchivedDirectory,
  SESSION_KIND,
  type PaperElementSubject,
  type PaperPickerSubject,
} from './model/paper.ts'
import { PermissionModeStore } from './model/permission-mode.ts'
import { shownBy } from './model/session-list.ts'
import { SessionNames } from './model/session-names.ts'
import { PlaceChanges } from './model/place-change.ts'
import { PlaceMemory, startOf, startOfOne, type PlaceTexts } from './model/place-memory.ts'
import type { CreatePlace } from './model/session-start.ts'
import { SessionPlaces } from './model/session-place.ts'
import type { SessionsWaiting } from './model/sessions-waiting.ts'
import { SessionWorkStore } from './model/session-work.ts'
import { SessionWorkspaces } from './model/session-workspaces.ts'
import { createSessionPicker, type SessionPicker } from './model/session-picker.ts'
import {
  DefinitionChoiceStore,
  type DefinitionChoiceSource,
  type DefinitionPicks,
} from './model/definition-choice.ts'
import {
  ResourceChoice,
  sessionResourcesOf,
  type SessionResources,
} from './model/session-resources.ts'
import {
  WorkspaceSelectionStore,
  type DrbChoiceSource,
  type WorkspaceChoiceSource,
} from './model/workspace-selection.ts'
import {
  sessionBlockRender,
  sessionCallDetail,
  sessionRunFailure,
  sessionComposerAttachments,
  sessionDock,
  sessionAgentSide,
  sessionAgentSideForm,
  sessionMentionOpen,
  sessionMentionOpenForm,
  sessionSide,
  sessionStatus,
  sessionToolCall,
  type SessionRunFailureSubject,
  type SessionBlockSubject,
  type SaidFromDrawing,
  type SessionToolCallSubject,
} from './points.ts'
import { ArchivedSessions } from './view/archive.tsx'
import { HeadingVerbs, type SessionVerbStores } from './view/session-verbs.tsx'
import { SessionOwnSettings } from './model/session-own-settings.ts'
import { SessionPins } from './model/session-pins.ts'
import { ChildSessionsStore } from './model/child-sessions.ts'
import { CallRecordsStore } from './model/call-records.ts'
import { LoopKindsStore } from './model/loop-kinds.ts'
import type { SessionLoopSource } from './model/session-loop.ts'
import {
  BackgroundHint,
  SideWithBackground,
  type LoopTab,
  type PlaceTab,
} from './view/background-pane.tsx'
import { MainArea } from './view/carrier-main.tsx'
import { Companion, COMPANION } from './view/companion.tsx'
import { ConversationPage, type ConversationPageProps } from './view/conversation-page.tsx'
import { FigureReport } from './view/figure-report.tsx'
import { ReadBlock, ReplyReceipt } from './view/read-block.tsx'
import { HistorySearch } from './view/history-search.tsx'
import { ModelAction } from './view/model-selection.tsx'
import type { ToolCallPart } from './view/block-slot.ts'
import { LookingChoice, type AccountPreferences } from './model/looking-choice.ts'
import type { ChangedFiles } from './model/pointing-ports.ts'
import { providedPointing } from './pointing-module.tsx'
import { LookingSetting } from './view/looking-setting.tsx'
import { PartDrawContext } from './view/part-draw.ts'
import { EntryFocusContext } from './view/shown-entry.ts'
import { PermissionModeAction } from './view/permission-mode.tsx'
import { QueuedInputs, SessionWork, type QueueReads } from './view/session-work.tsx'
import { sessionPaperItem, sessionPaperPick, sessionParts } from './parts.ts'
import { sessionSayItem } from './say-item.ts'
import { sessionKeys } from './session-keys.tsx'
import { PaperPicker, PaperSession } from './view/paper.tsx'
import { ToldFilesOpened, type ToldFileOpener } from './view/others-changed.tsx'
import { SessionListPanel, SessionListRail } from './view/session-list-panel.tsx'
import { SidePanel } from './view/side-panel.tsx'
import { SubjectOpener } from './view/subject-opener.tsx'
import { AttachedLine } from './view/attached-line.tsx'
import type { PlacePicking } from './view/place-picker.tsx'
import { PlacelessNotice } from './view/placeless-notice.tsx'
import { saveHearingOf, type SaveHearing } from './model/save-hearing.ts'
import { runsEndedOf, type SessionRunsEnded } from './model/runs-ended.ts'

import type { SessionCallFace } from './model/call-face.ts'

const BACKGROUND_HINT = 'background-calls'

export const CONVERSATION_PAGE = 'conversation'
export const SESSION_LIST = 'session-list'
export const ARCHIVED_SESSIONS = 'archived-sessions'
export const HISTORY_SEARCH_PAGE = 'history-search'
const PAGES = { conversation: CONVERSATION_PAGE, search: HISTORY_SEARCH_PAGE } as const

/** What other modules provide that the session interface takes when the assembly names it; it works without each. */
export type SessionUiOptions = Readonly<{
  modelChoices?: ServiceKey<ModelChoiceSource>
  workspaceChoices?: ServiceKey<WorkspaceChoiceSource>
  definitionChoices?: ServiceKey<DefinitionChoiceSource>
  definitionPicks?: DefinitionPicks
  placeTexts?: PlaceTexts
  pickDirectory?: () => Promise<string | null>
  drbChoices?: ServiceKey<DrbChoiceSource>
  attachedPlaces?: ServiceKey<AttachedSource>
  placeTab?: string
  drbPlace?: (drb: string) => Readonly<{ page: string; subject?: string }>
  blockReads?: ServiceKey<BlockReadsSource>
  canvasElement?: RenderPointSink<PaperElementSubject>
  canvasPicker?: RenderPointSink<PaperPickerSubject>
  composerAssistant?: ServiceKey<ComposerAssistant>
  pictureIntake?: ServiceKey<PictureIntake>
  sessionLoop?: ServiceKey<SessionLoopSource>
  callFace?: ServiceKey<SessionCallFace>
  sessionsWaiting?: ServiceKey<SessionsWaiting>
  webPreview?: (props: WebPreviewProps) => ReactNode
  fileSources?: ServiceKey<FileSources>
  fileViewer?: ServiceKey<FileViewer>
  passedOnCall?: PassedOnReader
  toldFiles?: ServiceKey<ToldFileOpener>
  /** Where the settings page takes what a person sets for themselves alone. */
  personalSettings?: PointSink<Readonly<Record<string, never>>>
  preferences?: ServiceKey<AccountPreferences>
  changedFiles?: ServiceKey<ChangedFiles>
  drafts?: DeviceDrafts
  passages?: string
  leaving?: (allKept: () => Promise<boolean>) => () => void
}>

/** Where a jump to a session goes: the shell's navigate takes these two, and the conversation page opens it. */
export function conversationTarget(
  session: string,
  run?: string,
): Readonly<{ page: string; subject: string }> {
  return {
    page: CONVERSATION_PAGE,
    subject: writeConversationSubject(run === undefined ? { session } : { session, run }),
  }
}

/** Where a contribution to the composer gives back what the message being written carries. */
export const sessionComposerIntakeKey = serviceKey<ComposerDrafts>('session.composer-intake')
export const sessionComposerKey = serviceKey<SessionComposer>('session.composer')
export const sessionModelChoiceKey =
  serviceKey<Pick<ModelChoiceAsk, 'open'>>('session.model-choice')
export const sessionPickerKey = serviceKey<SessionPicker>('session.picker')
export const sessionPreviewKey = serviceKey<SessionPreview>('session.preview')
export type SessionSideOpener = Readonly<{ open: (session: string, side: string) => void }>
export const sessionSideOpenerKey = serviceKey<SessionSideOpener>('session.side-opener')
export const sessionSaveHearingKey = serviceKey<SaveHearing>('session.save-hearing')
export const sessionRunsEndedKey = serviceKey<SessionRunsEnded>('session.runs-ended')
export const sessionResourcesKey = serviceKey<SessionResources>('session.resources')

const SESSION_POINTS = [
  sessionDock,
  sessionAgentSide,
  sessionSide,
  sessionStatus,
  sessionCallDetail,
  sessionComposerAttachments,
  sessionBlockRender,
  sessionToolCall,
  sessionRunFailure,
  sessionMentionOpen,
]

const GUEST_FORMS = [
  [sessionAgentSide.name, sessionAgentSideForm],
  [sessionMentionOpen.name, sessionMentionOpenForm],
] as const

function blockDrawer(shell: ShellService, reads: BlockReads, scope: string | undefined) {
  return (
    session: string,
    kind: string,
    source: BlockSource,
    fallback: ReactNode,
    point: ReadsPoint,
    preview?: Pick<SessionBlockSubject, 'openPreview'>,
  ) => (
    <ReadBlock
      reads={reads}
      tenant={scope}
      session={session}
      point={point}
      message={source.message}
      block={source.block}
      draw={read =>
        sessionBlockRender.draw(
          shell,
          kind,
          { session, ...source, ...preview, ...(read === undefined ? {} : { read }) },
          () => fallback,
        )
      }
    />
  )
}

function replyDrawer(reads: BlockReads, scope: string | undefined) {
  return (session: string, run: string, point: ReadsPoint) => (
    <ReplyReceipt reads={reads} tenant={scope} session={session} point={point} run={run} />
  )
}

/** The call another one passes on: the tool it is for, what it hands that tool, and the blocks of the result that tool did not write. */
export type PassedOnCall = Readonly<{
  name: string
  arguments: unknown
  notItsBlock: (block: string | undefined) => boolean
}>

export type PassedOnReader = (name: string, args: unknown) => PassedOnCall | null

const passesNothingOn: PassedOnReader = () => null

type SayIn = (session: string, words: string) => Promise<SaidFromDrawing>

const UNASKED =
  'say(words) speaks as the person: call it in answer to what they just did in the drawing'
const personJustActed = (): boolean => navigator.userActivation?.isActive === true

function sayingIn(workspaces: SessionWorkspaces, scope: string | undefined): SayIn {
  return async (session, words) => {
    if (!personJustActed()) return { kind: 'failed', reason: UNASKED }
    const tenant = scope === undefined ? undefined : readTenantText(scope)
    if (scope === undefined || tenant === undefined) return { kind: 'failed', reason: GONE }
    const lease = workspaces.acquire(scope, tenant)
    try {
      const said = await lease.driver.say({ kind: 'session', session }, words)
      return said.kind === 'failed' ? said : { kind: said.kind }
    } finally {
      lease.release()
    }
  }
}

/** The block of a result that says how it is shown to the person; the model does not read it. */
const RESULT_VIEW = 'omne.result-view'
const ofTheView = (block: string | undefined): boolean => block === RESULT_VIEW

function resultViewOf(part: ToolCallPart): string | null {
  const found = part.result?.parts.find(each => each.kind === 'text' && ofTheView(each.block))
  return found?.kind === 'text' ? found.text : null
}

/** A call still being written is drawn only by a drawing that says it draws that too. */
function toolCallDrawer(
  shell: ShellService,
  sayIn: SayIn,
  passedOn: PassedOnReader = passesNothingOn,
) {
  return (session: string, part: ToolCallPart, generic: () => ReactNode): ReactNode => {
    const name = part.name ?? part.writing
    if (name === undefined) return generic()
    const generating = part.state === 'generating'
    const args = generating ? partialJson(part.raw ?? '') : part.arguments
    const base = {
      session,
      call: part.reference ?? null,
      state: generating && !part.ended ? ('writing' as const) : toolCallState(part),
      why: toolCallWhy(part),
      brief: part.result?.brief ?? null,
      say: (words: string) => sayIn(session, words),
    }
    const drawn = (call: Omit<SessionToolCallSubject, keyof typeof base>, or: () => ReactNode) =>
      generating && sessionToolCall.item(shell, call.name)?.['writing'] !== true
        ? or()
        : sessionToolCall.draw(shell, call.name, { ...base, ...call }, or)
    const shown = resultViewOf(part)
    // The drawing of the tool itself comes first, then the view its result carries, then the plain line.
    const viewed = () =>
      shown === null
        ? generic()
        : sessionBlockRender.draw(
            shell,
            RESULT_VIEW,
            {
              session,
              message: part.reference ?? '',
              block: RESULT_VIEW,
              content: { view: shown, result: toolResultText(part, ofTheView), call: part.callId },
            },
            generic,
          )
    const withLine = () =>
      shown === null ? (
        generic()
      ) : (
        <>
          {generic()}
          {viewed()}
        </>
      )
    const own = () =>
      drawn({ name, arguments: args, result: toolResultText(part, ofTheView) }, withLine)
    const target = passedOn(name, args)
    return target === null
      ? own()
      : drawn(
          {
            name: target.name,
            arguments: target.arguments,
            result: toolResultText(
              part,
              block => target.notItsBlock(block) || ofTheView(block),
            ),
          },
          own,
        )
  }
}

const fragments = (entries: readonly Readonly<{ id: string; node: ReactNode }>[]) =>
  entries.map(entry => <Fragment key={entry.id}>{entry.node}</Fragment>)

/** The places of the open session whose items stand one after another, as the page draws them. */
function placesOf(shell: ShellService) {
  return {
    dock: (session: string) => sessionDock.slot(shell, { session }, fragments),
    decisions: (session: string) =>
      sessionDock.slot(shell, { session }, entries =>
        fragments(entries.filter(entry => entry.id !== BACKGROUND_HINT)),
      ),
    status: (session: string) => sessionStatus.slot(shell, { session }, fragments),
    failure: (subject: SessionRunFailureSubject) =>
      sessionRunFailure.slot(shell, subject, fragments),
    attachments: (session: string, draft: string) =>
      sessionComposerAttachments.slot(shell, { session, draft }, fragments),
  }
}

function sideDrawer(
  shell: ShellService,
  background: BackgroundCallsStore,
  loop: LoopTab,
  place: PlaceTab,
  scope: string | undefined,
) {
  return (session: string, preview?: AttachedEntry, definition?: string): ReactNode =>
    sessionSide.slot(shell, { session }, entries => {
      const shown = preview === undefined ? entries : [...entries, preview]
      if (scope === undefined) return <SidePanel entries={shown} />
      const draw = (matched: readonly AttachedEntry[]) => (
        <SideWithBackground
          key={JSON.stringify([scope, session])}
          entries={shown}
          matched={matched.map(entry => ({
            ...entry,
            label: entry.label ?? entry.id,
            id: JSON.stringify([sessionAgentSide.name, definition, entry.id]),
          }))}
          store={background}
          loop={loop}
          place={place}
          tenant={scope}
          session={session}
          detail={call => sessionCallDetail.slot(shell, { session, call }, fragments)}
        />
      )
      return !definition
        ? shell.arranged('', '', () => draw([]))
        : sessionAgentSide.slot(shell, definition, { session }, draw)
    })
}

function mainDrawer(
  loop: LoopTab,
  scope: string | undefined,
): NonNullable<ConversationPageProps['main']> {
  return (state, driver, conversation) =>
    scope === undefined ? (
      conversation
    ) : (
      <MainArea
        loop={loop}
        scope={scope}
        state={state}
        driver={driver}
        conversation={conversation}
      />
    )
}

function workOf(
  held: SessionWorkStore,
  scope: string | undefined,
  attach: ComposerDraftStore['giveBack'],
) {
  return {
    work: (session: string, revision: string | null, reads: QueueReads): ReactNode =>
      scope === undefined ? null : (
        <SessionWork
          store={held}
          tenant={scope}
          session={session}
          revision={revision}
          {...reads}
          attach={attach}
        />
      ),
    queue: (session: string, revision: string | null, inLine: InLine): ReactNode =>
      scope === undefined ? null : (
        <QueuedInputs
          store={held}
          tenant={scope}
          session={session}
          revision={revision}
          inLine={inLine}
          attach={attach}
        />
      ),
  }
}

// The composer reads how many calls wait for a person from what the session work last read; it asks nothing.
function waitingCallsOf(held: SessionWorkStore) {
  return {
    subscribe: (tenant: string, session: string, listener: () => void) =>
      held.subscribe(tenant, session, listener),
    count: (tenant: string, session: string) => {
      const calls = held.read(tenant, session).calls
      return calls.kind === 'read' ? calls.items.length : 0
    },
  }
}

const shownOn = (shell: ShellService, page = CONVERSATION_PAGE) => ({
  get: () => shell.page.get() === page,
  subscribe: (listener: () => void) => shell.page.subscribe(listener),
})

function companionItem(
  shell: ShellService,
  workspaces: SessionWorkspaces,
  background: BackgroundCallsStore,
): ItemOf<'float'> {
  const show = (): void => shell.navigate(CONVERSATION_PAGE)
  return {
    id: COMPANION,
    order: 0,
    render: float => (
      <Companion
        workspaces={workspaces}
        background={background}
        shell={shell}
        float={float}
        onShow={show}
      />
    ),
  }
}

type SearchClient = ConstructorParameters<typeof HistorySearchStore>[0] &
  ConstructorParameters<typeof TitleSearchStore>[0]

const searching = (client: SearchClient, places: WorkspaceSelectionStore) => ({
  search: new HistorySearchStore(client),
  titles: new TitleSearchStore(client),
  places,
})

function searchPage(
  shell: ShellService,
  { search, titles, places }: ReturnType<typeof searching>,
  workspaces: SessionWorkspaces,
  focus: EntryFocus,
  archived: ArchivedDirectory,
): void {
  const shown = shownOn(shell, HISTORY_SEARCH_PAGE)
  shell.contribute('pages', {
    id: HISTORY_SEARCH_PAGE,
    title: '搜索',
    order: 1,
    icon: 'search',
    group: 'utility',
    render: ({ scope }) => (
      <HistorySearch
        store={search}
        titles={titles}
        places={places}
        workspaces={workspaces}
        archived={archived}
        shown={shown}
        scope={scope}
        onShow={(session, entry) => {
          if (entry !== null) focus.set({ session, entry })
          shell.navigate(CONVERSATION_PAGE)
        }}
      />
    ),
  })
}

type ListGiven = Omit<Parameters<typeof SessionListPanel>[0], 'scope' | 'onShow'>

function listItem(
  shell: ShellService,
  given: ListGiven,
  around: (node: ReactNode) => ReactNode,
): ItemOf<'sidebar'> {
  const show = (): void => shell.navigate(CONVERSATION_PAGE)
  return {
    id: SESSION_LIST,
    order: 0,
    render: ({ scope }) => (
      <PartDrawContext.Provider value={shell}>
        <SessionListPanel {...given} scope={scope} onShow={show} />
      </PartDrawContext.Provider>
    ),
    rail: ({ scope }) =>
      around(<SessionListRail workspaces={given.workspaces} scope={scope} onShow={show} />),
  }
}

function archivedItem(archive: ArchiveStore, workspaces: SessionWorkspaces): ItemOf<'sidebar'> {
  return {
    id: ARCHIVED_SESSIONS,
    order: 1,
    render: ({ scope }) =>
      scope === undefined ? null : (
        <ArchivedSessions store={archive} workspaces={workspaces} tenant={scope} />
      ),
  }
}

function putOnCanvas(
  shell: ShellService,
  options: SessionUiOptions,
  workspaces: SessionWorkspaces,
  archived: ArchivedDirectory,
): void {
  const open = (session: string): void => {
    const target = conversationTarget(session)
    shell.navigate(target.page, target.subject)
  }
  if (options.canvasElement !== undefined) {
    sessionPaperItem.declare(shell)
    options.canvasElement.put(shell, SESSION_KIND, ({ scope, subject }) => (
      <PaperSession
        workspaces={workspaces}
        archived={archived}
        scope={scope}
        subject={subject}
        onOpen={open}
      />
    ))
  }
  if (options.canvasPicker !== undefined) {
    sessionPaperPick.declare(shell)
    options.canvasPicker.put(shell, SESSION_KIND, ({ scope, subject }) => (
      <PaperPicker workspaces={workspaces} scope={scope} subject={subject} />
    ))
  }
}

const needsOf = (options: SessionUiOptions) => ({
  session: needProtocol<ClientOf<SessionProtocol>>(sessionProtocol),
  modelChoices: needPoint(options.modelChoices, { optional: true }),
  workspaceChoices: needPoint(options.workspaceChoices, { optional: true }),
  definitionChoices: needPoint(options.definitionChoices, { optional: true }),
  drbChoices: needPoint(options.drbChoices, { optional: true }),
  attachedPlaces: needPoint(options.attachedPlaces, { optional: true }),
  blockReads: needPoint(options.blockReads, { optional: true }),
  assistant: needPoint(options.composerAssistant, { optional: true }),
  pictureIntake: needPoint(options.pictureIntake, { optional: true }),
  loop: needPoint(options.sessionLoop, { optional: true }),
  call: needPoint(options.callFace, { optional: true }),
  waiting: needPoint(options.sessionsWaiting, { optional: true }),
  fileSources: needPoint(options.fileSources, { optional: true }),
  fileViewer: needPoint(options.fileViewer, { optional: true }),
  toldFiles: needPoint(options.toldFiles, { optional: true }),
  preferences: needPoint(options.preferences, { optional: true }),
  changedFiles: needPoint(options.changedFiles, { optional: true }),
})

type Apply = UiModuleDefinition<ReturnType<typeof needsOf>>['apply']
type Given = Parameters<Apply>

function providedModelChoiceAsk(provide: Given[2]): ModelChoiceAsk {
  const ask = createModelChoiceAsk()
  provide(sessionModelChoiceKey, ask)
  return ask
}

function archivesOf(client: Given[1]['session']) {
  const archive = new ArchiveStore(client)
  const archived = new ArchivedDirectory(client)
  return { archive, archived, standing: archivedStanding(archive, archived) }
}

function onReturn(read: () => void): () => void {
  const back = (): void => {
    if (document.visibilityState === 'visible') read()
  }
  window.addEventListener('focus', back)
  document.addEventListener('visibilitychange', back)
  return () => {
    window.removeEventListener('focus', back)
    document.removeEventListener('visibilitychange', back)
  }
}

function providedDrafts({ drafts: device, leaving }: SessionUiOptions, provide: Given[2]) {
  const drafts = new ComposerDraftStore(new DraftDesk(device))
  provide(sessionComposerIntakeKey, drafts)
  return { drafts, stay: leaving?.(drafts.desk.allKept) ?? (() => undefined) }
}

function providedWorkspaces(
  client: Given[1]['session'],
  provide: Given[2],
  { memory, store, changes }: PlacePicking,
  { desk }: ComposerDraftStore,
  taken: (() => void)[],
): SessionWorkspaces {
  const newPlace = (tenant: string) => {
    const { last } = memory.read(tenant)
    if (last === null) return {}
    return store.isOneOnly() ? startOfOne(last) : startOf(last)
  }
  const starts = {
    newPlace,
    together: store.together.bind(store),
    leftOut: (tenant: string, session: string, { resourceName = '', leftOut = [] }: CreatePlace) =>
      changes.leftOut({ tenant, session }, resourceName, leftOut),
  }
  const workspaces = new SessionWorkspaces({ client, starts, outbox: desk.outbox })
  provide(sessionRunsEndedKey, runsEndedOf(workspaces))
  taken.push(onReturn(() => workspaces.cameBack()))
  return workspaces
}

function providedDoor(provide: Given[2]): PreviewDoor {
  const door = new PreviewDoor()
  provide(sessionPreviewKey, door)
  return door
}

function drbOpenerOf(shell: Given[0], place: SessionUiOptions['drbPlace']) {
  if (place === undefined) return undefined
  return (drb: string): void => {
    const { page, subject } = place(drb)
    shell.navigate(page, subject)
  }
}

const verbStoresOf = (client: Given[1]['session'], names: SessionNames) => ({
  names,
  pins: new SessionPins(client),
  settings: new SessionOwnSettings(client),
})

const verbsDrawer =
  (
    stores: SessionVerbStores & Readonly<{ settings: SessionOwnSettings }>,
    workspaces: SessionWorkspaces,
    scope: string | undefined,
  ): NonNullable<ConversationPageProps['more']> =>
  (session, at) =>
    scope === undefined ? null : (
      <HeadingVerbs
        stores={stores}
        workspaces={workspaces}
        settings={stores.settings}
        tenant={scope}
        session={session}
        {...at}
      />
    )

type HeadingProps = Readonly<{
  stores: Readonly<{
    models: ModelSelectionStore
    modes: PermissionModeStore
  }>
  at: Readonly<{ tenant: string; session: string }>
}>

function SessionHeading({ stores, at }: HeadingProps) {
  return (
    <>
      <ModelAction store={stores.models} {...at} />
      <PermissionModeAction store={stores.modes} {...at} />
    </>
  )
}

function providedPlaces(
  options: SessionUiOptions,
  client: Given[1]['session'],
  provide: Given[2],
  workspaces: () => SessionWorkspaces,
): Readonly<{ picking: PlacePicking; choice: ResourceChoice; place: PlaceTab }> {
  const store = new WorkspaceSelectionStore(client)
  const memory = new PlaceMemory(options.placeTexts ?? null)
  const choice = new ResourceChoice()
  const resources = sessionResourcesOf(store, choice)
  provide(sessionResourcesKey, resources)
  const { pickDirectory } = options
  const changes = new PlaceChanges(store, memory, tenant => workspaces().peek(tenant)?.loadList())
  const picking = {
    store,
    memory,
    changes,
    ...(pickDirectory === undefined ? {} : { pickDirectory }),
  }
  return { picking, choice, place: { id: options.placeTab, resources } }
}

const titlesIn =
  (workspaces: SessionWorkspaces) =>
  (tenant: string, session: string): string | null => {
    const list = workspaces.peek(tenant)?.getState().list
    const listed = list === undefined ? null : shownBy(list)
    return listed?.sessions.find(each => each.session === session)?.title ?? null
  }

function attachedLine(
  { picking, choice }: Omit<ReturnType<typeof providedPlaces>, 'place'>,
  stores: Readonly<{ work: SessionWorkStore; background: BackgroundCallsStore }>,
  onOpenDrb: ((drb: string) => void) | undefined,
  titleOf: (tenant: string, session: string) => string | null,
  scope: string | undefined,
): NonNullable<ConversationPageProps['attached']> {
  return (session, now) =>
    scope === undefined ? null : (
      <AttachedLine
        {...picking}
        {...now}
        choice={choice}
        {...stores}
        tenant={scope}
        session={session}
        titleOf={each => titleOf(scope, each)}
        {...(onOpenDrb === undefined ? {} : { onOpenDrb })}
      />
    )
}

const placelessNotice =
  (
    memory: PlaceMemory,
    tenant: string | undefined,
  ): NonNullable<ConversationPageProps['placeless']> =>
  (refused, driver) => (
    <PlacelessNotice refused={refused} memory={memory} tenant={tenant} driver={driver} />
  )

const listStores = (client: ClientOf<SessionProtocol>, options: SessionUiOptions) => {
  const belonging = new SessionPlaces(client)
  return {
    definitions: new DefinitionChoiceStore(client, options.definitionPicks ?? null),
    belonging,
    page: { belonging, names: new SessionNames(client) },
  }
}

const enterOf = (shell: Given[0]) => (session: string) => {
  const target = conversationTarget(session)
  shell.navigate(target.page, target.subject)
}

const sideOpenerOf = (shell: Given[0], focus: EntryFocus): SessionSideOpener => ({
  open(session, side) {
    enterOf(shell)(session)
    focus.set({ session, side })
  },
})

function hintBackground(shell: Given[0], background: BackgroundCallsStore): void {
  sessionDock.contribute(shell, {
    id: BACKGROUND_HINT,
    order: 10,
    render: ({ scope, subject }) =>
      scope === undefined ? null : (
        <BackgroundHint store={background} tenant={scope} session={subject.session} />
      ),
  })
}

/** Null where the account keeps nothing: then there is nothing to set, and it is on. */
function lookingChoiceOf(
  shell: Given[0],
  { personalSettings, preferences: isKept }: SessionUiOptions,
  { preferences }: Pick<Given[1], 'preferences'>,
  taken: (() => void)[],
): LookingChoice | null {
  if (isKept === undefined) return null
  const choice = new LookingChoice()
  const followed = (keeper: AccountPreferences): (() => void) => {
    const follow = (): void => choice.follow(shell.login.state() === 'signed-in' ? keeper : null)
    const stop = shell.login.subscribe(follow)
    follow()
    return () => {
      stop()
      choice.follow(null)
    }
  }
  taken.push(
    attachWhile(preferences, followed),
    onReturn(() => choice.refresh()),
  )
  personalSettings?.contribute(shell, {
    id: 'session.looking-at',
    order: 10,
    render: () => <LookingSetting choice={choice} />,
  })
  return choice
}

const apply = (
  options: SessionUiOptions,
  shell: Given[0],
  {
    session: client,
    modelChoices,
    workspaceChoices,
    definitionChoices,
    drbChoices,
    attachedPlaces,
    blockReads,
    assistant,
    pictureIntake,
    loop,
    call,
    fileSources: sources,
    fileViewer: viewer,
    toldFiles,
    ...listReads
  }: Given[1],
  provide: Given[2],
): ReturnType<Apply> => {
  for (const own of [...sessionParts, ...SESSION_POINTS]) own.declare(shell)
  for (const [key, form] of GUEST_FORMS) shell.putItem({ point: 'plugin.guest-forms', key }, form)
  const models = new ModelSelectionStore(client)
  const { drafts, stay } = providedDrafts(options, provide)
  provide(sessionPickerKey, createSessionPicker(client))
  const door = providedDoor(provide)
  const reads = new BlockReads()
  const { place, ...placed } = providedPlaces(options, client, provide, () => workspaces)
  const places = placed.picking.store
  const listed = { ...listStores(client, options), ...listReads }
  const taken = [
    stay,
    attachWhile(modelChoices, source => models.attach(source)),
    attachWhile(workspaceChoices, source => places.attach(source)),
    attachWhile(definitionChoices, source => listed.definitions.attach(source)),
    attachWhile(drbChoices, source => places.attachDrbs(source)),
    attachWhile(attachedPlaces, source => places.attachPlaces(source)),
    attachWhile(blockReads, source => reads.attach(source)),
  ]
  const workspaces = providedWorkspaces(client, provide, placed.picking, drafts, taken)
  const background = new BackgroundCallsStore(client)
  const loopTab: LoopTab = {
    source: loop,
    children: new ChildSessionsStore(client),
    enter: enterOf(shell),
    kinds: new LoopKindsStore(client),
    records: new CallRecordsStore(client),
  }
  const modes = new PermissionModeStore(client)
  const held = new SessionWorkStore(client)
  const waitingCalls = waitingCallsOf(held)
  const focus = new EntryFocus()
  provide(sessionSideOpenerKey, sideOpenerOf(shell, focus))
  const figure = new SessionFigure(report => shell.figure(report))
  const conversationShown = shownOn(shell)
  const { archive, archived, standing } = archivesOf(client)
  const resources = { resources: place.resources, archived: standing }
  provide(sessionSaveHearingKey, saveHearingOf(workspaces, resources))
  const verbs = { ...verbStoresOf(client, listed.page.names), archive }
  putOnCanvas(shell, options, workspaces, archived)
  const keys = sessionKeys(shell, workspaces, client, PAGES, placed, drafts)
  provide(sessionComposerKey, keys.composer)
  const modelAsk = providedModelChoiceAsk(provide)
  hintBackground(shell, background)
  const looking = lookingChoiceOf(shell, options, listReads, taken)
  const said = { ...keys, looking, focus, passages: options.passages }
  const around = providedPointing(shell, provide, placed.picking, listReads.changedFiles, said)
  shell.contribute('float', companionItem(shell, workspaces, background))
  const spoken = sessionSayItem(shell, workspaces, CONVERSATION_PAGE, pictureIntake)
  shell.contribute('say', spoken.item)
  const list = listItem(
    shell,
    { workspaces, ...placed, ...listed, conversationShown, verbs },
    keys.around,
  )
  for (const item of [list, archivedItem(archive, workspaces)]) shell.contribute('sidebar', item)
  shell.contribute('pages', {
    id: CONVERSATION_PAGE,
    title: '对话',
    order: 0,
    icon: 'conversation',
    render: ({ scope, subject }) =>
      around(
        <EntryFocusContext.Provider value={focus}>
          <PartDrawContext.Provider value={shell}>
            <ModelChoiceAskContext.Provider value={modelAsk}>
              <SubjectOpener
                workspaces={workspaces}
                scope={scope}
                subject={subject}
                focus={focus}
              />
              <FigureReport
                workspaces={workspaces}
                scope={scope}
                background={background}
                figure={figure}
              />
              <ToldFilesOpened opener={toldFiles} workspaces={workspaces} scope={scope}>
                <ConversationPage
                  workspaces={workspaces}
                  scope={scope}
                  {...listed.page}
                  {...workOf(held, scope, drafts.giveBack)}
                  heading={session =>
                    scope === undefined ? null : (
                      <SessionHeading stores={{ models, modes }} at={{ tenant: scope, session }} />
                    )
                  }
                  more={verbsDrawer(verbs, workspaces, scope)}
                  waitingCalls={waitingCalls}
                  attached={attachedLine(
                    placed,
                    { work: held, background },
                    drbOpenerOf(shell, options.drbPlace),
                    titlesIn(workspaces),
                    scope,
                  )}
                  placeless={placelessNotice(placed.picking.memory, scope)}
                  call={call}
                  archived={standing}
                  {...placesOf(shell)}
                  drafts={drafts}
                  assistant={assistant}
                  block={blockDrawer(shell, reads, scope)}
                  preview={{ sources, viewer, door }}
                  {...(options.webPreview === undefined ? {} : { webPreview: options.webPreview })}
                  reply={replyDrawer(reads, scope)}
                  toolCall={toolCallDrawer(
                    shell,
                    sayingIn(workspaces, scope),
                    options.passedOnCall,
                  )}
                  side={sideDrawer(shell, background, loopTab, place, scope)}
                  main={mainDrawer(loopTab, scope)}
                />
              </ToldFilesOpened>
            </ModelChoiceAskContext.Provider>
          </PartDrawContext.Provider>
        </EntryFocusContext.Provider>,
      ),
  })
  searchPage(shell, searching(client, places), workspaces, focus, archived)
  return () => {
    for (const stop of taken) stop()
    spoken.close()
  }
}

export function createSessionUiModule(options: SessionUiOptions = {}) {
  return defineUiModule({
    name: 'session-ui',
    needs: needsOf(options),
    apply: (shell, needs, provide) => apply(options, shell, needs, provide),
  })
}

export const sessionUiModule = createSessionUiModule()
