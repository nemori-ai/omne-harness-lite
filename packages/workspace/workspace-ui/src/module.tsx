import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  attachWhile,
  needPoint,
  needProtocol,
  PROTOCOLS_POINT,
  serviceKey,
  type PointSink,
  type Reader,
  type ServiceKey,
} from '@omne-harness/shell-contract'
import { defineUiModule, type ShellService } from '@omne-harness/shell-contract/cordis'
import { workspaceProtocol, type WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { useMemo, useSyncExternalStore } from 'react'
import { changedFiles, type ChangedFiles } from './model/changed-files.ts'
import { createWorkspaceChoices, writablePlaces, type WorkspaceChoices } from './model/choices.ts'
import { changesKit } from './changes-kit.ts'
import { copiesKit, type CopiesKit } from './copies-kit.ts'
import { crewKit, gatherCrew } from './crew-kit.tsx'
import type { CrewKit } from './view/crew-block.tsx'
import { conventionView } from './convention-point.ts'
import { copiesHere, type CopiesHere } from './model/copies-here.ts'
import { conventionPlaces } from './model/convention-places.ts'
import { DirectoryConventions } from './model/directory-conventions.ts'
import { createDirectoryOpener } from './model/open-directory.ts'
import { TurnedDown } from './model/turned-down.ts'
import { ConventionTab } from './view/convention-tab.tsx'
import { draftsOf, type DraftMarks } from './model/file-drafts.ts'
import { fileReads } from './model/file-reads.ts'
import { fileWrites } from './model/file-writes.ts'
import { followedFiles } from './model/followed-files.ts'
import { createFileOpener, type FileOpener } from './model/open-file.ts'
import { SaveNames } from './model/save-names.ts'
import { ShownInTree } from './model/shown-in-tree.ts'
import { TreeDoubts } from './model/tree-doubts.ts'
import { treeMemory, type TextStore } from './model/tree-memory.ts'
import { treeWrites } from './model/tree-writes.ts'
import { notOpenedWords } from './model/words.ts'
import { workspaceParts } from './parts.ts'
import { KIND } from './model/file-identity.ts'
import { mentionOpener } from './model/mention-opener.ts'
import type {
  AccountPreferences,
  AttachedReader,
  CompareFiles,
  DoingReader,
  FilePlace,
  MentionOpener,
  MentionOpenSink,
  Pointing,
  SessionOpening,
  SessionTitles,
  SideOpener,
  SurfacePlace,
} from './ports.ts'
import { PointingContext } from './view/point-at.tsx'
import type { SaveHearing, WorkspaceFileOpener } from './told-ports.ts'
import { ElsewherePanel } from './view/elsewhere-panel.tsx'
import { FilesTab, type FilesKit } from './view/files-tab.tsx'
import { OnShow } from './view/on-show.tsx'
import { StillAttached } from './view/still-attached.tsx'
import { WorkspacesPage } from './view/workspaces-page.tsx'

export const WORKSPACES_PAGE_ID = 'workspaces'
export const WORKSPACES_PAGE_ORDER = 14
/** The tab beside a session that shows the files of what it works in. */
export const WORKSPACE_FILES_ID = 'workspace.files'
const WORKSPACE_FILES_ORDER = 0

/** The instances a tenant can work in, on the client tree while `workspace/v1` is mounted. */
export const workspaceFileOpenerKey = serviceKey<WorkspaceFileOpener>('workspace.file-opener')
export const workspaceChangedFilesKey = serviceKey<ChangedFiles>('workspace.changed-files')
export const workspaceCopiesHereKey = serviceKey<CopiesHere>('workspace.copies-here')
export const workspaceChoicesKey = serviceKey<WorkspaceChoices>('workspace.choices')

type Viewer = Readonly<{ drafts: DraftMarks; compare?: CompareFiles }>

/** Where the files beside a session go, who tells what it works in and who shows a file: the assembly says. */
export type SessionFiles = Readonly<{
  side: PointSink<Readonly<{ session: string }>>
  attached: ServiceKey<AttachedReader>
  place: ServiceKey<FilePlace>
  surfaces?: ServiceKey<SurfacePlace>
  viewer?: ServiceKey<Viewer>
  hearing?: ServiceKey<SaveHearing>
  pointing?: ServiceKey<Pointing>
  mentionOpen?: MentionOpenSink
  sideOpener?: ServiceKey<SideOpener>
  doing?: ServiceKey<DoingReader>
  opening?: ServiceKey<SessionOpening>
  titles?: ServiceKey<SessionTitles>
  toolCall?: Readonly<{ name: string }>
  preferences?: ServiceKey<AccountPreferences>
}>

export type WorkspaceUiOptions = Readonly<{
  files?: SessionFiles
  store?: () => TextStore
}>

const now = (): number =>
  /* wall-clock: internal-name -- The instant a save is named at is told to the service, which compares it with its own. */ Date.now()

const after = (ms: number, run: () => void): (() => void) => {
  const timer = setTimeout(run, ms)
  return () => clearTimeout(timer)
}

function FilesOf({
  attached,
  pointing,
  scope,
  ...rest
}: Readonly<{
  kit: FilesKit
  attached: Reader<AttachedReader>
  pointing: Reader<Pointing>
  scope: string
  session: string
}>) {
  const reader = useSyncExternalStore(attached.subscribe, attached.get)
  const points = useSyncExternalStore(pointing.subscribe, pointing.get)
  const tenant = useMemo(() => readTenantText(scope), [scope])
  return reader === undefined || tenant === undefined ? null : (
    <PointingContext.Provider value={points ?? null}>
      <FilesTab {...rest} attached={reader} scope={scope} tenant={tenant} />
    </PointingContext.Provider>
  )
}

type Later = 'write-file' | 'read-conventions' | 'list-copies'
const WORKSPACE_PROTOCOL = `${workspaceProtocol.name}/v${String(workspaceProtocol.major)}`

/** Whether the server the connection is to now offers it; one that tells no revision has the first. */
function serves(shell: Pick<ShellService, 'registry'>, operation: Later): boolean {
  const served = shell
    .registry()
    .placed.find(({ point, key }) => point === PROTOCOLS_POINT && key === WORKSPACE_PROTOCOL)
  const { peerRevision = 1 } = (served?.item ?? {}) as Readonly<{ peerRevision?: number }>
  return peerRevision >= workspaceProtocol.operations[operation].since
}

const servedBy = (shell: ShellService) => ({
  isServed: () => serves(shell, 'list-copies'),
  scope: () => shell.scope.get(),
  side: WORKSPACE_FILES_ID,
})

function filesBesideSession(
  shell: ShellService,
  client: ClientOf<WorkspaceProtocol>,
  side: SessionFiles['side'],
  given: Readonly<{
    attached: Reader<AttachedReader>
    place: Reader<FilePlace>
    surfaces: Reader<SurfacePlace>
    choices: WorkspaceChoices
    viewer: Reader<Viewer>
    hearing: Reader<SaveHearing>
    pointing: Reader<Pointing>
    sideOpener: Reader<SideOpener>
    doing: Reader<DoingReader>
    copies: CopiesKit
    preferences: Reader<AccountPreferences>
    store: WorkspaceUiOptions['store']
  }>,
): Readonly<{
  open: FileOpener
  opener: MentionOpener
  changed: ChangedFiles
  crew: CrewKit
  stop: () => void
}> {
  const reads = fileReads(client)
  const names = new SaveNames(now)
  const writes = fileWrites(client, names)
  const changes = treeWrites(client, names, () => serves(shell, 'write-file'))
  const drafts = draftsOf(given.viewer)
  const { stop, ...followed } = followedFiles({
    client,
    reads,
    drafts,
    store: given.store,
    tenant: () => readTenantText(shell.scope.get() ?? ''),
  })
  const { fresh } = followed
  const open = createFileOpener({
    reads,
    writes,
    ...followed,
    after,
    place: () => given.place.get(),
    choices: tenant => writablePlaces(given.choices, tenant),
    drawBeside: (ask, shown, now) => (
      <>
        <OnShow shown={shown} />
        <StillAttached attached={given.attached} now={now} />
        <ElsewherePanel ask={ask} />
      </>
    ),
    seen: file => void fresh.look(file),
    saved: (file, version) => void fresh.saved(file, version),
    hasDraft: identity => drafts.read().has(identity),
    hearing: ({ scope, session }, { at: { workspace, instance }, path }, isLate) =>
      given.hearing.get()?.begin(scope, session, { workspace, instance, path }, isLate),
  })
  const doubts = new TreeDoubts(changes)
  const memory = treeMemory(given.store)
  const shown = new ShownInTree()
  const turnedDown = new TurnedDown(after)
  const stopFollowing = followAccount(shell, given.preferences, turnedDown)
  const conventions = new DirectoryConventions({
    client,
    names,
    turnedDown,
    isServed: () => serves(shell, 'read-conventions'),
    after,
  })
  const seenInTab = {
    shell,
    conventions,
    places: conventionPlaces(given.store),
    reads,
    writes,
    changes,
    doubts,
    ...followed,
    memory,
    open,
    attached: given.attached,
  }
  const openDirectory = createDirectoryOpener({
    place: () => given.surfaces.get(),
    draw: (place, sight, identity) => (
      <ConventionTab key={identity} kit={seenInTab} place={place} sight={sight} />
    ),
  })
  const changesNow = changesKit({ ...given, client, reads })
  const kit = {
    reads,
    changes,
    doubts,
    ...followed,
    open,
    drafts,
    memory,
    shown,
    conventions,
    openDirectory,
    changed: changesNow,
  }
  side.contribute(shell, {
    id: WORKSPACE_FILES_ID,
    order: WORKSPACE_FILES_ORDER,
    label: '文件',
    fills: true,
    render: ({ scope, subject: { session } }) =>
      scope === undefined ? null : (
        <FilesOf
          key={session}
          kit={kit}
          attached={given.attached}
          pointing={given.pointing}
          scope={scope}
          session={session}
        />
      ),
  })
  const opener = mentionOpener({
    reads,
    attached: () => given.attached.get(),
    open,
    openLanding: changesNow.openNamed,
    show(session, file) {
      const beside = given.sideOpener.get()
      if (beside === undefined) return false
      shown.ask(session, file)
      beside.open(session, WORKSPACE_FILES_ID)
      return true
    },
  })
  return {
    open,
    opener,
    changed: changedFiles(given.attached, fresh),
    crew: crewKit({ ...given, changes: changesNow, side: WORKSPACE_FILES_ID }),
    stop() {
      stopFollowing()
      turnedDown.close()
      stop()
    },
  }
}

const followAccount = (
  { login }: Pick<ShellService, 'login'>,
  preferences: Reader<AccountPreferences>,
  turnedDown: TurnedDown,
): (() => void) =>
  attachWhile(preferences, keeper => {
    const follow = (): void => turnedDown.follow(login.state() === 'signed-in' ? keeper : null)
    const stop = login.subscribe(follow)
    follow()
    return () => {
      stop()
      turnedDown.follow(null)
    }
  })

/** The workspaces page, placed always; the list of instances only while `workspace/v1` is served; the files beside
 *  a session where the assembly says there is a place for them. */
export const createWorkspaceUiModule = ({ files, store }: WorkspaceUiOptions = {}) =>
  defineUiModule({
    name: 'workspace-ui',
    needs: {
      workspace: needProtocol<ClientOf<WorkspaceProtocol>>(workspaceProtocol),
      attached: needPoint(files?.attached, { optional: true }),
      place: needPoint(files?.place, { optional: true }),
      surfaces: needPoint(files?.surfaces, { optional: true }),
      viewer: needPoint(files?.viewer, { optional: true }),
      hearing: needPoint(files?.hearing, { optional: true }),
      pointing: needPoint(files?.pointing, { optional: true }),
      sideOpener: needPoint(files?.sideOpener, { optional: true }),
      doing: needPoint(files?.doing, { optional: true }),
      opening: needPoint(files?.opening, { optional: true }),
      titles: needPoint(files?.titles, { optional: true }),
      preferences: needPoint(files?.preferences, { optional: true }),
    },
    apply(shell, { workspace: client, ...given }, provide) {
      for (const part of workspaceParts) part.declare(shell)
      conventionView.declare(shell)
      const choices = createWorkspaceChoices(client)
      const copies = copiesKit({ ...servedBy(shell), client, ...given })
      provide(workspaceCopiesHereKey, copiesHere(copies.book, copies.isServed))
      provide(workspaceChoicesKey, choices)
      shell.contribute('pages', {
        id: WORKSPACES_PAGE_ID,
        title: '工作区',
        order: WORKSPACES_PAGE_ORDER,
        icon: 'folder',
        render: ({ scope }) =>
          scope === undefined ? null : (
            <WorkspacesPage
              client={client}
              tenant={scope}
              onChange={choices.touch}
              copies={copies}
            />
          ),
      })
      const beside =
        files === undefined
          ? null
          : filesBesideSession(shell, client, files.side, {
              ...given,
              choices,
              copies,
              store,
            })
      if (beside === null) return undefined
      provide(workspaceChangedFilesKey, beside.changed)
      provide(workspaceFileOpenerKey, {
        async open(from, { workspace, instance, name, path }) {
          const tenant = readTenantText(from.scope)
          if (tenant === undefined) return notOpenedWords(path, '不知道现在登录的是谁')
          const root = { at: { tenant, workspace, instance }, name: name ?? '' }
          const opened = await beside.open(root, path, name !== null, from)
          return opened.kind === 'not-opened' ? notOpenedWords(path, opened.reason) : null
        },
      })
      files?.mentionOpen?.put(shell, KIND, beside.opener)
      if (files?.toolCall !== undefined) gatherCrew(shell, files.toolCall, beside.crew)
      return beside.stop
    },
  })
