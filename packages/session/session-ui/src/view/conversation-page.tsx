import type { LiveStatus } from '../model/content.ts'
import type { Placeless } from '../model/session-start.ts'
import {
  BackIcon,
  ConversationIcon,
  EmptyState,
  formatDay,
  IconButton,
  OpenIcon,
  LoadingState,
  OutOfTouch,
  RetryIcon,
  NoticeLine,
  InlineNotice,
} from '@omne-harness/ui-kit'
import type { RunOutcome } from '@omne-harness/session-protocol'
import type { AttachedEntry, Reader } from '@omne-harness/shell-contract'
import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { SessionBlockSubject } from '../points.ts'
import { useArchived } from './archived.ts'
import { ArchivedLine } from './archived-line.tsx'
import { OpenPreview } from './open-preview.tsx'
import { pendingInputView, waitsInLine } from './pending-input.tsx'
import {
  PreviewBoundary,
  PreviewContext,
  type PreviewActions,
  type WebPreviewProps,
} from './preview.tsx'
import type { InLine } from '../model/waiting-words.ts'
import type { ArchivedStanding } from '../model/archive.ts'
import type { ReadsPoint } from '../model/block-reads.ts'
import type { ComposerAssistant } from '../model/composer-assistant.ts'
import {
  EMPTY_CONTENT,
  mayWaitAfterLast,
  runStartOf,
  terminalOf,
  type Content,
  type HistoryEntry,
} from '../model/content.ts'
import type { ComposerDraftStore } from '../model/composer-drafts.ts'
import {
  conversationItems,
  firstFrom,
  inLine,
  movedSince,
  joinCalls,
  joinFailures,
  sentKey,
  type BlockSource,
  type Item,
} from '../model/conversation.ts'
import { dayStarts } from '../model/days.ts'
import type { FileSources, FileViewer, PreviewDoor } from '../model/preview-files.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import type { SessionNames } from '../model/session-names.ts'
import type { SessionPlaces } from '../model/session-place.ts'
import { EarlierSessionContext, usePlace } from './use-place.ts'
import { isListedFrozen, wasFrozen } from '../model/frozen.ts'
import { shownBy } from '../model/session-list.ts'
import { useRenaming, useTitle } from './session-title.tsx'
import type { Older } from '../model/older-pages.ts'
import { underWay, type Open, type PendingInput, type State } from '../model/session-machine.ts'
import type { SessionWorkspaces } from '../model/session-workspaces.ts'
import type { Cause, Waiting } from '../model/waiting.ts'
import type { SessionRunFailureSubject } from '../points.ts'
import {
  BlockSlotContext,
  GatheredSlotContext,
  ReplySlotContext,
  ToolCallSlotContext,
  type Gathering,
  type ToolCallPart,
} from './block-slot.ts'
import { useGatheredItems, useGatheredSlot } from './use-gathered.ts'
import { WayToEnd } from './way-to-end.tsx'
import type { AttachedNow } from './attached-line.tsx'
import { Composer } from './composer.tsx'
import { HeadingFoldContext, HeadingRevisionContext, useHeadingFold } from './heading-fold.tsx'
import { SessionMore } from './session-more.tsx'
import type { QueueReads } from './session-work.tsx'
import type { SessionVerbsAt } from './session-verbs.tsx'
import { NativeCall, useCallFace } from './call-places.tsx'
import { CallFolds, CallFoldsContext } from './call-transcript.tsx'
import type { SessionCallFace } from '../model/call-face.ts'
import { handedBy, lastSaid, openCall } from '../model/live-call.ts'
import { PartDrawContext } from './part-draw.ts'
import { ItemView, speakerOf } from './parts.tsx'
import { useReadsPoint } from './read-block.tsx'
import { useFollowBottom, useOlderAbove } from './scroll.ts'
import { FigureControl, SideFrameContext, useSideFrame } from './side-frame.tsx'
import { SideToggle } from './side-toggle.tsx'
import { TranscriptRow, usePublication } from './transcript-arrivals.tsx'
import { OpenHistoryContext, useOpenHistory } from './open-history.ts'
import { useSession } from './use-session.ts'
import { WaitingNotice, waitingAnchor } from './waiting-notice.tsx'
import { PointAtSaid } from './said-passage.tsx'
import { useFurtherBack, useSeeking, useShownEntry, useShownSide } from './shown-entry.ts'
import { sessionBackdrop, sessionHeader, sessionHeaderTitle, sessionTranscript } from '../parts.ts'

type WaitingCalls = Readonly<{
  subscribe: (tenant: string, session: string, listener: () => void) => () => void
  count: (tenant: string, session: string) => number
}>

export type ConversationPageProps = Readonly<{
  workspaces: SessionWorkspaces
  scope: string | undefined
  belonging?: SessionPlaces
  names?: SessionNames
  dock: (session: string) => ReactNode
  side: (session: string, preview?: AttachedEntry, definition?: string) => ReactNode
  status?: (session: string) => ReactNode
  call?: Reader<SessionCallFace>
  decisions?: (session: string) => ReactNode
  /** What the domain that knows how to set a failed run right puts under its reason. */
  failure?: (subject: SessionRunFailureSubject) => ReactNode
  /** What a person should know before the first words of a session. */
  opening?: (session: string) => ReactNode
  drafts: ComposerDraftStore
  attachments?: (session: string, draft: string) => ReactNode
  assistant?: Reader<ComposerAssistant>
  block?: Parts['block']
  preview?: Parts['preview']
  toolCall?: Parts['toolCall']
  gathering?: Gathering | undefined
  reply?: Parts['reply']
  heading?: (session: string) => ReactNode
  /** Verbs on the open session in its `⋯`, such as archiving it; each tells what came of it through `say`. */
  more?: (session: string, at: SessionVerbsAt) => ReactNode
  /** What the open session still holds, read again at each log position. */
  work?: Parts['work']
  queue?: Parts['queue']
  waitingCalls?: WaitingCalls
  attached?: Parts['attached']
  placeless?: Parts['placeless']
  archived?: ArchivedStanding
  webPreview?: (props: WebPreviewProps) => ReactNode
  main?: Parts['main']
}>

export function ConversationPage({
  workspaces,
  scope,
  dock,
  side,
  status = () => null,
  failure = () => null,
  opening = () => null,
  call,
  decisions = () => null,
  drafts,
  attachments = () => null,
  assistant,
  block = (_session, _kind, _source, fallback) => fallback,
  preview = {},
  toolCall = (_session, _part, generic) => generic(),
  gathering,
  reply = () => null,
  heading = () => null,
  more = () => null,
  work = () => null,
  queue = () => null,
  waitingCalls,
  attached = () => null,
  placeless = () => null,
  archived,
  webPreview,
  belonging,
  names,
  main = (_state, _driver, conversation) => conversation,
}: ConversationPageProps) {
  const handle = useSession(workspaces, scope)
  // Without a session there is no header and no seat: the figure stays at home (OD-42).
  switch (handle.kind) {
    case 'waiting':
      return <div className="omne-session-page" />
    case 'unreadable':
      return (
        <div className="omne-session-page">
          <NoticeLine
            notice={{ kind: 'refused', text: '读不出当前账户，这一页打不开。重新登录再试。' }}
          />
        </div>
      )
    case 'ready':
      return (
        <Page
          driver={handle.driver}
          scope={scope}
          dock={dock}
          side={side}
          main={main}
          status={status}
          failure={failure}
          opening={opening}
          call={call}
          decisions={decisions}
          drafts={drafts}
          attachments={attachments}
          assistant={assistant}
          block={block}
          preview={preview}
          toolCall={toolCall}
          gathering={gathering}
          reply={reply}
          heading={heading}
          more={more}
          work={work}
          queue={queue}
          waitingCalls={waitingCalls}
          attached={attached}
          placeless={placeless}
          archived={archived}
          webPreview={webPreview}
          {...(belonging === undefined ? {} : { belonging })}
          {...(names === undefined ? {} : { names })}
        />
      )
  }
}

type Parts = Readonly<{
  scope: string | undefined
  belonging?: SessionPlaces
  names?: SessionNames
  dock: (session: string) => ReactNode
  status: (session: string) => ReactNode
  call: Reader<SessionCallFace> | undefined
  decisions: (session: string) => ReactNode
  failure: (subject: SessionRunFailureSubject) => ReactNode
  opening: (session: string) => ReactNode
  drafts: ComposerDraftStore
  attachments: (session: string, draft: string) => ReactNode
  assistant: Reader<ComposerAssistant> | undefined
  block: (
    session: string,
    kind: string,
    source: BlockSource,
    fallback: ReactNode,
    point: ReadsPoint,
    preview?: Pick<SessionBlockSubject, 'openPreview'>,
  ) => ReactNode
  preview: PreviewSupply
  toolCall: (session: string, part: ToolCallPart, generic: () => ReactNode) => ReactNode
  gathering: Gathering | undefined
  reply: (session: string, run: string, point: ReadsPoint) => ReactNode
  work: (session: string, revision: string | null, reads: QueueReads) => ReactNode
  queue: (session: string, revision: string | null, inLine: InLine) => ReactNode
  waitingCalls: WaitingCalls | undefined
  attached: (session: string, now: AttachedNow) => ReactNode
  placeless: (refused: Placeless, driver: SessionDriver) => ReactNode
  archived: ArchivedStanding | undefined
  webPreview: ((props: WebPreviewProps) => ReactNode) | undefined
  main: (state: Open, driver: SessionDriver, conversation: ReactNode) => ReactNode
}>

export type PreviewSupply = Readonly<{
  sources?: Reader<FileSources>
  viewer?: Reader<FileViewer>
  door?: PreviewDoor
}>

const NOTHING: Reader<never> = { get: () => undefined, subscribe: () => () => undefined }

function useGiven<T>(reader: Reader<T> = NOTHING): T | undefined {
  return useSyncExternalStore(reader.subscribe, reader.get)
}

const NO_ENTRIES: readonly HistoryEntry[] = []

function Page({
  driver,
  side,
  heading,
  more,
  ...parts
}: Parts & {
  readonly driver: SessionDriver
  readonly side: (session: string, preview?: AttachedEntry, definition?: string) => ReactNode
  readonly heading: (session: string) => ReactNode
  readonly more: (session: string, at: SessionVerbsAt) => ReactNode
}) {
  const { session: state, list } = useSyncExternalStore(driver.subscribe, driver.getState)
  const made = useMade(state)
  const [page, setPage] = useState<HTMLDivElement | null>(null)
  const known = state.kind === 'open' || state.kind === 'unavailable' ? state.session : null
  const open = state.kind === 'open' ? state.session : null
  const listed = shownBy(list)?.sessions.find(item => item.session === known)
  const place = usePlace(parts.belonging, parts.scope, known, list.issued)
  const frame = useSideFrame(page, JSON.stringify([parts.scope, open]))
  useShownSide(open, frame.present, frame.reveal)
  const title = useTitle(state, listed, place?.title)
  const rename = useRenaming(parts.names, { tenant: parts.scope, session: open, title }, () =>
    driver.loadList(),
  )
  const fold = useHeadingFold(frame.header, title)
  const drawer = useContext(PartDrawContext)
  const sources = useGiven(parts.preview.sources)
  const viewer = useGiven(parts.preview.viewer)
  const outOfTouch = useBackInTouch(driver)
  const history = useOpenHistory(state)
  if (state.kind === 'none')
    return (
      <div className="omne-session-page" data-empty="" ref={setPage}>
        <Backdrop empty />
        <Body state={state} driver={driver} {...parts} />
      </div>
    )
  const header = () => (
    <header className="omne-session-bar" ref={frame.header} {...sessionHeader.props}>
      <h2 className="omne-session-title" ref={fold.title} {...sessionHeaderTitle.props}>
        {place?.parent == null ? null : (
          <IconButton
            label="回到上级对话"
            size="icon-compact"
            onClick={() => driver.openSession(place.parent as string)}
          >
            <BackIcon aria-hidden="true" />
          </IconButton>
        )}
        {rename.field ?? title}
      </h2>
      <FigureControl frame={frame} definition={listed?.definition} />
      <div className="omne-session-bar-end" ref={fold.end}>
        {known === null ? null : <OpenPreview />}
        <HeadingFoldContext.Provider value={fold.bar}>
          <HeadingRevisionContext.Provider value={state.kind === 'open' ? state.revision : null}>
            {open === null ? null : heading(open)}
          </HeadingRevisionContext.Provider>
        </HeadingFoldContext.Provider>
        {known === null ? null : (
          <SessionMore
            key={known}
            session={known}
            verbs={state.kind === 'open' ? more : null}
            pinned={listed === undefined && place?.parent !== null ? null : listed?.pinned === true}
            folded={open !== null && fold.folded > 0 ? fold.folded : 0}
            choices={heading}
            renaming={rename.renaming}
          />
        )}
        <SideToggle frame={frame} />
      </div>
    </header>
  )
  return (
    <SideFrameContext.Provider value={frame}>
      <PreviewBoundary
        key={JSON.stringify([parts.scope, known])}
        scope={parts.scope}
        session={known}
        openedThrough={state.kind === 'open' ? state.openedThrough : null}
        readThrough={state.kind === 'open' ? state.content.readThrough : null}
        entries={
          state.kind === 'open' || state.kind === 'unavailable' ? state.content.entries : NO_ENTRIES
        }
        sources={sources}
        viewer={viewer}
        door={parts.preview.door}
        {...(parts.webPreview === undefined ? {} : { webPreview: parts.webPreview })}
        listFiles={known === null ? undefined : () => driver.deliveredFiles(known)}
      >
        {preview => (
          <OpenHistoryContext.Provider value={history}>
            <div className="omne-session-page" ref={setPage}>
              <Backdrop empty={false} />
              {drawer === null ? header() : sessionHeader.draw(drawer, header, { title })}
              <div className="omne-session-body">
                <div className="omne-session-main">
                  <EarlierSessionContext.Provider value={place?.earlier ?? null}>
                    <Body state={state} made={made} driver={driver} {...parts} />
                  </EarlierSessionContext.Provider>
                  {outOfTouch ? null : <ConnectionLine state={state} />}
                </div>
                {state.kind === 'open' ? side(state.session, preview, listed?.definition) : null}
              </div>
            </div>
          </OpenHistoryContext.Provider>
        )}
      </PreviewBoundary>
    </SideFrameContext.Provider>
  )
}

function useMade(state: State): string | null {
  const before = useRef<State['kind']>(state.kind)
  const [made, setMade] = useState<string | null>(null)
  useEffect(() => {
    if (before.current === 'creating' && state.kind === 'open') setMade(state.session)
    before.current = state.kind
  }, [state])
  return made
}

function Backdrop({ empty }: { readonly empty: boolean }) {
  const drawer = useContext(PartDrawContext)
  if (drawer === null) return null
  const drawn = sessionBackdrop.draw(drawer, () => null, { empty })
  return drawn === null || drawn === undefined ? null : (
    <div className="omne-session-backdrop" aria-hidden="true">
      {drawn}
    </div>
  )
}

/** While the shell says the connection is gone the page says nothing more; once it is back the session is observed now. */
function useBackInTouch(driver: SessionDriver): boolean {
  const outOfTouch = useContext(OutOfTouch)
  const was = useRef(outOfTouch)
  useEffect(() => {
    if (was.current && !outOfTouch) driver.backInTouch()
    was.current = outOfTouch
  }, [driver, outOfTouch])
  return outOfTouch
}

function ConnectionLine({ state }: { readonly state: State }) {
  if (state.kind !== 'open' || state.observation.kind !== 'reconnecting') return null
  return <LoadingState className="omne-session-connection" label="更新断开了，正在重连……" />
}

function Body({
  state,
  made = null,
  driver,
  ...parts
}: Parts & {
  readonly state: State
  readonly made?: string | null
  readonly driver: SessionDriver
}) {
  switch (state.kind) {
    case 'none':
      return (
        <div className="omne-empty" data-empty="none">
          {state.placeless !== undefined ? (
            parts.placeless(state.placeless, driver)
          ) : state.notice === null ? null : (
            <NoticeLine notice={state.notice} />
          )}
          <EmptyState icon={ConversationIcon} title="点「新建会话」开始一段对话。" />
        </div>
      )
    case 'creating':
      return (
        <div className="omne-empty">
          {state.notice === null || state.confirm === 'asking' ? (
            <LoadingState label="正在建会话……" />
          ) : (
            <NoticeLine
              notice={state.notice}
              action={
                state.confirm === 'unknown'
                  ? { label: '再确认一次', onClick: () => driver.confirmCreate(), icon: RetryIcon }
                  : undefined
              }
            />
          )}
        </div>
      )
    case 'unavailable':
      return (
        <>
          <InlineNotice tone="neutral">{state.notice.text}</InlineNotice>
          <Conversation
            epoch={state.session}
            content={state.content}
            runActive={false}
            inputs={[]}
            waiting={null}
            driver={driver}
          />
        </>
      )
    case 'open':
      return parts.main(
        state,
        driver,
        <OpenSession
          key={state.session}
          state={state}
          claim={made === state.session}
          driver={driver}
          {...parts}
        />,
      )
  }
}

const previewOf = (preview: PreviewActions | null, source: BlockSource) =>
  preview === null ? undefined : { openPreview: () => preview.openFile(source) }

function OpenNotices({ state }: { readonly state: Open }) {
  return (
    <>
      {state.notice === null ? null : <NoticeLine notice={state.notice} />}
      {state.history.failure === null ? null : <NoticeLine notice={state.history.failure} />}
      {state.older.failure === null ? null : <NoticeLine notice={state.older.failure} />}
    </>
  )
}

function OpenSession({
  state,
  claim,
  driver,
  scope,
  dock,
  status,
  failure,
  opening,
  call,
  decisions,
  drafts,
  attachments,
  assistant,
  block,
  toolCall,
  gathering,
  reply,
  work,
  queue,
  waitingCalls,
  attached,
  archived,
}: Parts & { readonly state: Open; readonly claim: boolean; readonly driver: SessionDriver }) {
  const face = useCallFace(call)
  const { said, handed } = useOpenCall(state.content.entries)
  const waiting = useWaitingCalls(waitingCalls, scope, state.session)
  const shut = useArchived(archived, scope, state.session, driver)
  const [restored, setRestored] = useState(false)
  const preview = useContext(PreviewContext)
  const running = underWay(state.run)
  const { entries } = state.content
  const reads = useMemo(
    () => ({ inLine: inLine(entries, running), movedSince: movedSince(entries) }),
    [entries, running],
  )
  const { session } = state
  const point = useReadsPoint(state)
  const frozen = useFrozen(state, driver)
  const workspaces = attached(session, {
    revision: state.revision,
    shut: shut ? '会话已归档' : frozen ? '会话已冻结' : null,
    running,
    inLine: reads.inLine,
  })
  const drawn = useMemo(
    () => (kind: string, source: BlockSource, fallback: ReactNode) =>
      block(
        session,
        kind,
        source,
        fallback,
        point,
        kind === 'file' ? previewOf(preview, source) : undefined,
      ),
    [block, session, point, preview],
  )
  const called = useMemo(
    () => (part: ToolCallPart, generic: () => ReactNode) => toolCall(session, part, generic),
    [toolCall, session],
  )
  const together = useGatheredSlot(session, gathering)
  const replied = useMemo(
    () => (run: string) => reply(session, run, point),
    [reply, session, point],
  )
  return (
    <BlockSlotContext.Provider value={drawn}>
      <ToolCallSlotContext.Provider value={called}>
        <GatheredSlotContext.Provider value={together}>
          <ReplySlotContext.Provider value={replied}>
            <NativeCall
              face={face}
              place={scope === undefined || shut ? null : { tenant: scope, session }}
              said={said}
              handed={handed}
              decisions={decisions(session)}
            >
              {({ bar, entry }) => (
                <>
                  <OpenNotices state={state} />
                  <Conversation
                    epoch={state.session}
                    gathering={gathering}
                    content={state.content}
                    older={state.older}
                    runActive={underWay(state.run)}
                    inputs={state.inputs}
                    waiting={state.waiting}
                    driver={driver}
                    dock={dock(state.session)}
                    queue={queue(state.session, state.revision, reads.inLine)}
                    failure={cause =>
                      failure({
                        session: state.session,
                        cause: cause.kind,
                        detail: cause.detail,
                        fault: cause.fault,
                      })
                    }
                  />
                  {state.waiting.fact.kind === 'waiting'
                    ? null
                    : work(state.session, state.revision, reads)}
                  {isUnbegun(state) && !shut ? opening(state.session) : null}
                  <div className="omne-call-deck">
                    {bar}
                    {shut && archived !== undefined && scope !== undefined ? (
                      <>
                        <ArchivedLine
                          restore={async () => {
                            setRestored(true)
                            const said = await archived.restore(scope, state.session)
                            driver.loadList()
                            return said
                          }}
                        />
                        {workspaces}
                      </>
                    ) : (
                      <Composer
                        state={state}
                        claim={claim || restored}
                        driver={driver}
                        scope={scope}
                        status={status(state.session)}
                        waiting={waiting}
                        call={entry}
                        drafts={drafts}
                        attachments={attachments}
                        workspaces={workspaces}
                        {...(assistant === undefined ? {} : { assistant })}
                      />
                    )}
                  </div>
                </>
              )}
            </NativeCall>
          </ReplySlotContext.Provider>
        </GatheredSlotContext.Provider>
      </ToolCallSlotContext.Provider>
    </BlockSlotContext.Provider>
  )
}

/** Read to its end, with nothing said in it and nothing on its way. */
const isUnbegun = ({ content, inputs, run }: Open): boolean =>
  content.readThrough !== null &&
  inputs.length === 0 &&
  !underWay(run) &&
  !content.entries.some(({ kind }) => kind.startsWith('message.') || kind.startsWith('run.'))

function useFrozen(state: Open, driver: SessionDriver): boolean {
  const { entries } = state.content
  const written = useMemo(() => wasFrozen(entries), [entries])
  const listed = useSyncExternalStore(driver.subscribe, () =>
    isListedFrozen(driver.getState(), state.session),
  )
  return written || listed
}

const NOTHING_TO_STOP = () => {}

function useOpenCall(entries: Open['content']['entries']) {
  return useMemo(() => {
    const open = openCall(entries)
    return open === null
      ? { said: [], handed: 0 }
      : { said: lastSaid(entries, open), handed: handedBy(entries, open) }
  }, [entries])
}

function useWaitingCalls(
  calls: WaitingCalls | undefined,
  tenant: string | undefined,
  session: string,
): number {
  const subscribe = useCallback(
    (listener: () => void) =>
      calls === undefined || tenant === undefined
        ? NOTHING_TO_STOP
        : calls.subscribe(tenant, session, listener),
    [calls, tenant, session],
  )
  return useSyncExternalStore(subscribe, () =>
    calls === undefined || tenant === undefined ? 0 : calls.count(tenant, session),
  )
}

const WAITING_HOLD_MS = 1000

const waitsUnread = (waiting: Waiting | null): boolean =>
  waiting?.fact.kind === 'unread' && waiting.reading !== null

// On first showing, a failed run's transcript waits (bounded) for its notice, so the notice does not push it away.
function useHeldForWaiting(loaded: boolean, held: boolean): boolean {
  const [shown, setShown] = useState(false)
  const [expired, setExpired] = useState(false)
  const holding = !shown && held && !expired
  if (!shown && loaded && !holding) setShown(true)
  useEffect(() => {
    if (!holding) return
    const timer = setTimeout(() => setExpired(true), WAITING_HOLD_MS)
    return () => clearTimeout(timer)
  }, [holding])
  return holding
}

function useShownOnce(now: boolean): boolean {
  const [shown, setShown] = useState(false)
  useLayoutEffect(() => {
    if (now && !shown) setShown(true)
  }, [now, shown])
  return shown
}

type MarkerWeight = 'unspoken' | 'receipt' | 'failed'

/** Only a failed run's line is drawn, in the failure colour; completion is the reply's receipt, the rest say nothing. */
const TERMINAL_WEIGHT: Readonly<Record<RunOutcome, MarkerWeight>> = {
  completed: 'receipt',
  failed: 'failed',
  cancelled: 'unspoken',
  'handed-off': 'unspoken',
}

function markerWeights(entries: readonly HistoryEntry[]): ReadonlyMap<string, MarkerWeight> {
  const weights = new Map<string, MarkerWeight>()
  for (const entry of entries) {
    const outcome = terminalOf(entry)?.outcome ?? null
    if (outcome !== null) weights.set(entry.entryId, TERMINAL_WEIGHT[outcome])
    else if (entry.kind === 'run.started' || entry.kind === 'run.terminal')
      weights.set(entry.entryId, 'unspoken')
  }
  return weights
}

const saysSomething = (item: Item): boolean =>
  item.kind !== 'message' ||
  item.parts.some(part => part.kind !== 'text' || part.text.trim() !== '')

function drawnItems(
  drawn: Pick<Content, 'entries' | 'segments' | 'kept' | 'replies'>,
  runActive: boolean,
  weights: ReadonlyMap<string, MarkerWeight>,
): readonly Item[] {
  const items = conversationItems({ ...EMPTY_CONTENT, ...drawn }, runActive)
  return joinCalls(joinFailures(items.filter(item => weights.get(item.key) !== 'unspoken')))
}

function noticeOf(
  waiting: Waiting | null,
  entries: Open['content']['entries'],
  driver: SessionDriver,
  shown: boolean,
  retried: boolean,
  queue: ReactNode | undefined,
  failure: ((cause: Cause) => ReactNode) | undefined,
): ReactNode {
  return (
    <WaitingNotice
      waiting={waiting}
      entries={entries}
      driver={driver}
      still={!shown}
      retried={retried}
      queue={queue}
      {...(failure === undefined ? {} : { failure })}
    />
  )
}

function Conversation({
  epoch,
  gathering,
  content,
  older,
  runActive,
  inputs,
  waiting,
  driver,
  dock,
  failure,
  queue,
}: {
  readonly epoch: string
  readonly gathering?: Gathering | undefined
  readonly content: Open['content']
  readonly older?: Older
  readonly runActive: boolean
  readonly inputs: readonly PendingInput[]
  readonly waiting: Waiting | null
  readonly driver: SessionDriver
  readonly dock?: ReactNode
  readonly failure?: (cause: Cause) => ReactNode
  readonly queue?: ReactNode
}) {
  const weights = useMemo(() => markerWeights(content.entries), [content.entries])
  const [folds] = useState(() => new CallFolds())
  const { entries: written, segments, kept, replies } = content
  const drawn = useMemo(
    () => drawnItems({ entries: written, segments, kept, replies }, runActive, weights),
    [written, segments, kept, replies, runActive, weights],
  )
  const writing = useMemo(
    () =>
      content.live === null
        ? []
        : conversationItems({ ...EMPTY_CONTENT, live: content.live }, runActive).filter(
            saysSomething,
          ),
    [content.live, runActive],
  )
  const { committed, live } = useGatheredItems(epoch, { drawn, writing }, gathering)
  const days = useDayStarts(committed, content.entries)
  const holding = useHeldForWaiting(
    content.readThrough !== null,
    mayWaitAfterLast(content) && waitsUnread(waiting),
  )
  const loaded = content.readThrough !== null && !holding
  const openSession = useCallback((session: string) => driver.openSession(session), [driver])
  const shownInputs = runActive ? inputs.filter(input => !waitsInLine(input)) : inputs
  const follow = useFollowBottom(sentLast(inputs), committed, live, shownInputs, waiting, holding)
  const { scroller, onScroll: followScroll, onClickCapture, leaveEnd } = follow
  const session = loaded ? epoch : null
  const { back, loadPage } = useFurtherBack(older, session, driver, leaveEnd)
  const checkAbove = useOlderAbove(scroller, committed[0]?.key ?? null, loadPage)
  const seeking = useSeeking(epoch) && loaded
  const onScroll = useCallback(() => {
    followScroll()
    checkAbove()
  }, [followScroll, checkAbove])
  const keys = [
    ...committed.map(rowKey),
    ...shownInputs.map(input => sentKey(input.messageId)),
    ...live.map(rowKey),
  ]
  const publication = usePublication(epoch, keys, loaded)
  const arriving = (key: string) => publication.arrivals.has(key)
  const anchor = waitingAnchor(committed, waiting)
  const anchored = committed.find(item => item.key === anchor)
  const retried = anchored?.kind === 'marker' && (anchored.failures ?? 1) > 1
  const entries = useMemo(() => committed.map(item => item.key), [committed])
  const startOf = useCallback(
    (run: string) => {
      const start = runStartOf(content.entries, run)
      return start === null ? null : (firstFrom(committed, start)?.key ?? start)
    },
    [content.entries, committed],
  )
  const rowSaying = useCallback((message: string) => rowOfMessage(committed, message), [committed])
  const found = useShownEntry(epoch, scroller, entries, loaded, startOf, back, rowSaying)
  const shown = useShownOnce(loaded)
  const notice = noticeOf(waiting, content.entries, driver, shown, retried, queue, failure)
  const earlier = useContext(EarlierSessionContext)
  const rows: ReactNode[] = []
  if (earlier !== null && loaded && !back.further)
    rows.push(<HandedFrom key="handed-from" from={earlier} open={openSession} />)
  for (const item of committed) {
    const key = rowKey(item)
    const day = days.get(item.key)
    if (day !== undefined) rows.push(<DayRow key={`day:${item.key}`} at={day} />)
    rows.push(
      <TranscriptRow
        key={key}
        arriving={arriving(key)}
        speaker={speakerOf(item)}
        entry={item.key}
        found={item.key === found}
      >
        <ItemView
          item={item}
          failed={weights.get(item.key) === 'failed'}
          receipt={weights.get(item.key) === 'receipt'}
        />
      </TranscriptRow>,
    )
    if (item.key === anchor) rows.push(<Fragment key="waiting-notice">{notice}</Fragment>)
  }
  if (anchor === null) rows.push(<Fragment key="waiting-notice">{notice}</Fragment>)
  for (const input of shownInputs) {
    const key = sentKey(input.messageId)
    rows.push(
      <TranscriptRow key={key} arriving={arriving(key)} speaker="user">
        {pendingInputView(input, driver)}
      </TranscriptRow>,
    )
  }
  for (const item of live)
    rows.push(
      <TranscriptRow key={rowKey(item)} arriving={arriving(rowKey(item))} speaker={speakerOf(item)}>
        <ItemView item={item} />
      </TranscriptRow>,
    )
  const transcript = (
    <div
      className="omne-conversation"
      ref={scroller}
      onScroll={onScroll}
      onClickCapture={onClickCapture}
      {...sessionTranscript.props}
    >
      {holding ? null : (
        <CallFoldsContext.Provider value={folds}>
          {rows}
          <LiveStatusLine status={content.liveStatus} />
        </CallFoldsContext.Provider>
      )}
      {dock === undefined ? null : <div className="omne-session-dock">{dock}</div>}
    </div>
  )
  return (
    <>
      {transcript}
      <PointAtSaid within={scroller} />
      {seeking ? (
        <LoadingState className="omne-session-connection" label="正在翻到那一条……" />
      ) : null}
      <WayToEnd away={follow.away} toEnd={follow.toEnd} />
    </>
  )
}

const rowOfMessage = (items: readonly Item[], message: string): string | null =>
  items.find(item => item.kind === 'message' && item.message === message)?.key ?? null

function LiveStatusLine({ status }: { readonly status: LiveStatus }) {
  if (status === null || status.kind === 'refreshing') return null
  return (
    <p className="omne-live-status" role="status">
      {liveStatusText(status)}
    </p>
  )
}

const WHY_AGAIN = {
  limited: '模型服务正在限流',
  unreachable: '连不上模型服务',
  failing: '模型服务暂时答不了',
} as const

const liveStatusText = (
  status: Exclude<LiveStatus, null | Readonly<{ kind: 'refreshing' }>>,
): string =>
  status.kind === 'gap'
    ? '回复有一段没收到，正在重新取……'
    : `${WHY_AGAIN[status.why]}，过一会儿自动再试第 ${status.nth} 次……`

const sentLast = (inputs: readonly PendingInput[]): string | null => inputs.at(-1)?.acceptId ?? null

function rowKey(item: Item): string {
  if (item.kind !== 'message') return item.key
  const sent = item.role === 'user' ? item.message : undefined
  return sent === undefined ? (item.row ?? item.key) : sentKey(sent)
}

const useDayStarts = (items: readonly Item[], entries: Open['content']['entries']) =>
  useMemo(() => dayStarts(items, entries, new Date()), [items, entries])

function DayRow({ at }: { readonly at: string }) {
  return (
    <div className="omne-marker omne-day">
      <time dateTime={at}>{formatDay(at, Date.now())}</time>
    </div>
  )
}

/** Where the history of a session whose work was dispatched to it starts: it says so, and opens the session it came from. */
function HandedFrom({
  from,
  open,
}: {
  readonly from: string
  readonly open: (session: string) => void
}) {
  return (
    <div className="omne-marker">
      这段会话的工作是派发来的
      <IconButton label="打开来源会话" size="icon-compact" onClick={() => open(from)}>
        <OpenIcon aria-hidden="true" />
      </IconButton>
    </div>
  )
}
