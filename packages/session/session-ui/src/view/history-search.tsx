import {
  Ago,
  Checkbox,
  CloseIcon,
  ConversationIcon,
  DirectorySearch,
  Disclosure,
  EmptyState,
  GlideMenu,
  IconButton,
  InlineNotice,
  ListReadingRow,
  LoadingState,
  PageColumn,
  PageHeader,
  RetryIcon,
  SearchIcon,
  Segmented,
  useAgeClock,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import {
  contentOf,
  groupsOf,
  incompleteText,
  indexText,
  sameAsk,
  unplacedText,
  type HistorySearchStore,
  type HitGroup,
  type SearchAsk,
  type SearchHit,
  type SearchView,
} from '../model/history-search.ts'
import type { ArchivedDirectory } from '../model/paper.ts'
import { readableSnippet } from '../model/search-snippet.ts'
import { sessionName, shownBy } from '../model/session-list.ts'
import type { SessionWorkspaces } from '../model/session-workspaces.ts'
import type { Titled, TitledView, TitleSearchStore } from '../model/title-search.ts'
import type { WorkspaceSelectionStore } from '../model/workspace-selection.ts'
import { ReadOnEnd } from './read-on-end.tsx'
import { ListWorkspace } from './session-list-workspace.tsx'
import { AGENT_NAME } from './side-frame.tsx'
import { useSession } from './use-session.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import { sessionSearch, sessionSearchHit } from '../parts.ts'

type Listed = Extract<SearchView, { kind: 'listed' }>

export type Named = Readonly<{ name: string; archived: boolean }>

type Props = Readonly<{
  store: HistorySearchStore
  titles: TitleSearchStore
  tenant: string
  /** The name of a session the open or the archived list knows. */
  nameOf: (session: string) => Named | null
  onOpen: (hit: SearchHit) => void
  onOpenSession: (session: string) => void
  /** The choice of one workspace, when the tenant's sessions work in more than one. */
  workspaceChoice?: (chosen: string | null, choose: (to: string | null) => void) => ReactNode
  shown?: boolean
}>

const KIND: Readonly<Record<SearchHit['kind'], string>> = {
  'message.user': '你说的',
  'message.assistant': `${AGENT_NAME} 说的`,
  'message.tool': '工具结果',
  'message.system_reminder': '系统提醒',
  'message.tool_internal': '内部工具消息',
  'message.compaction': '压缩摘要',
}
const MODES = [
  { value: 'words', label: '词' },
  { value: 'regex', label: '正则' },
] as const
const CLEAR = '清除搜索'
const NOTHING_ASKED: SearchAsk = {
  text: '',
  mode: 'words',
  caseSensitive: false,
  onlyMine: false,
  workspace: null,
}
/** How long the typing rests before the words are looked for. */
const REST_MS = 150
/** How many hits of a session are shown before the others are asked for. */
const FIRST = 3

const whoOf = ({ kind, part }: SearchHit): string => {
  if (part === 'thinking') return '想的'
  return part === 'call' ? '调用工具' : KIND[kind]
}

function HitRow({ hit, now, onOpen }: { hit: SearchHit; now: number; onOpen: () => void }) {
  const { before, match, after } = readableSnippet(hit.snippet)
  return (
    <li>
      <ListReadingRow
        {...sessionSearchHit.props}
        mark={<ConversationIcon aria-hidden="true" />}
        title={
          <span className="omne-search-snippet">
            {before}
            <mark>{match}</mark>
            {after}
          </span>
        }
        facts={
          <>
            {whoOf(hit)}
            {hit.at === null ? null : (
              <>
                {' · '}
                <Ago at={encodeInstant(hit.at)} now={now} />
              </>
            )}
          </>
        }
        onSelect={onOpen}
      />
    </li>
  )
}

type RowsProps = Readonly<{ now: number; onOpen: (hit: SearchHit) => void }>

function HitRows({ hits, now, onOpen }: RowsProps & { hits: readonly SearchHit[] }) {
  return (
    <ul className="omne-search-hits">
      {hits.map(hit => (
        <HitRow key={hit.position} hit={hit} now={now} onOpen={() => onOpen(hit)} />
      ))}
    </ul>
  )
}

/** What was found in one session: its name, the newest few, and the others where they are when asked for. */
function SessionHits({
  group: { session, hits },
  name,
  ...rows
}: RowsProps & { group: HitGroup; name: Named | null }) {
  const rest = hits.slice(FIRST)
  const called = name?.name ?? session.slice(0, 8)
  return (
    <section aria-label={called}>
      <h2 className="omne-search-session">
        {called}
        {name?.archived === true ? ' · 已归档' : null}
      </h2>
      <HitRows hits={hits.slice(0, FIRST)} {...rows} />
      {rest.length === 0 ? null : (
        <Disclosure label={`还有 ${String(rest.length)} 处`} className="omne-search-detail">
          <HitRows hits={rest} {...rows} />
        </Disclosure>
      )}
    </section>
  )
}

/** The sessions whose title holds the words, before what was said in any. */
function TitledSessions({
  view,
  now,
  onOpen,
}: {
  view: TitledView
  now: number
  onOpen: (session: string) => void
}) {
  if (view.kind === 'none') return null
  if (view.kind === 'unreadable') return <p className="omne-search-note">标题暂时搜不了。</p>
  if (view.sessions.length === 0) return null
  const factsOf = ({ archived, lastActivityAt }: Titled) => (
    <>
      标题
      {lastActivityAt === null ? null : (
        <>
          {' · '}
          <Ago at={encodeInstant(lastActivityAt)} now={now} />
        </>
      )}
      {archived ? ' · 已归档' : null}
    </>
  )
  return (
    <section aria-label="标题对上的会话">
      <ul className="omne-search-hits">
        {view.sessions.map(item => (
          <li key={item.session}>
            <ListReadingRow
              {...sessionSearchHit.props}
              mark={<ConversationIcon aria-hidden="true" />}
              title={sessionName(item)}
              facts={factsOf(item)}
              onSelect={() => onOpen(item.session)}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The end of a page: none found says so as a list does, with 清除搜索; one not through says why, then 接着搜. */
function ListedEnd({
  listed,
  titled,
  more,
  clear,
}: {
  listed: Listed
  /** Whether a session was found by its title: then the search did find something. */
  titled: boolean
  more: () => void
  clear: () => void
}) {
  const { incomplete, next } = listed
  if (incomplete === null)
    return (
      <>
        {listed.hits.length > 0 || titled ? null : (
          <EmptyState
            icon={SearchIcon}
            title={`没有匹配「${listed.ask.text.trim()}」的记录。`}
            action={
              <IconButton label={CLEAR} variant="outline" onClick={clear}>
                <CloseIcon aria-hidden="true" />
              </IconButton>
            }
          />
        )}
        <ReadOnEnd page={next === null ? null : listed} read={more} />
      </>
    )
  const index = indexText(incomplete)
  return (
    <div className="omne-search-end">
      <p className="omne-search-note">{incompleteText(incomplete)}</p>
      {index === null ? null : (
        <Disclosure label="详情" className="omne-search-detail">
          {index}
        </Disclosure>
      )}
      {next === null ? null : (
        <IconButton label="接着搜" size="icon-compact" onClick={more}>
          <RetryIcon aria-hidden="true" />
        </IconButton>
      )}
    </div>
  )
}

/** The search over every session: those with the words in their title, then what was said, thought and done in each, the newest first. */
export function HistorySearchPage({
  store,
  titles,
  tenant,
  nameOf,
  onOpen,
  onOpenSession,
  workspaceChoice,
  shown = false,
}: Props) {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, listener),
    [store, tenant],
  )
  const view = useSyncExternalStore(subscribe, () => store.read(tenant))
  const titled = useSyncExternalStore(
    useCallback((listener: () => void) => titles.subscribe(tenant, listener), [titles, tenant]),
    () => titles.read(tenant),
  )
  const [ask, setAsk] = useState<SearchAsk>(() => (view.kind === 'idle' ? NOTHING_ASKED : view.ask))
  // Each change builds on the form as it is now: two of them may come before the next render.
  const latest = useRef(ask)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const field = shown ? form.current?.querySelector('input') : null
    field?.focus()
    field?.select()
  }, [shown])
  const change = (part: Partial<SearchAsk>): SearchAsk => {
    latest.current = { ...latest.current, ...part }
    setAsk(latest.current)
    return latest.current
  }
  const resting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const composing = useRef(false)
  useEffect(() => () => clearTimeout(resting.current), [])
  const search = (now: SearchAsk) => {
    clearTimeout(resting.current)
    void store.search(tenant, now)
    void titles.search(tenant, now)
  }
  // Words are looked for once the typing rests; a pattern half written is not asked, nor is what an input method still holds.
  const searchAtRest = () => {
    clearTimeout(resting.current)
    const now = latest.current
    if (now.mode !== 'words' || composing.current) return
    resting.current = setTimeout(() => {
      const last = store.read(tenant)
      if (last.kind === 'idle' ? contentOf(now) !== null : !sameAsk(now, last.ask)) search(now)
    }, REST_MS)
  }
  const write = (text: string) => {
    const now = change({ text })
    if (text === '') search(now)
    else searchAtRest()
  }
  const choose = (part: Partial<SearchAsk>) => {
    const now = change(part)
    if (contentOf(now) !== null) search(now)
  }
  const clear = () => {
    write('')
    form.current?.querySelector('input')?.focus()
  }
  const hits = view.kind === 'idle' ? [] : view.hits
  const byTitle = titled.kind === 'listed' && titled.sessions.length > 0
  const now = useAgeClock(hits.length > 0 || byTitle)
  const listed = view.kind === 'listed' ? view : null
  return (
    <PageColumn className="omne-search" {...sessionSearch.props}>
      <PageHeader title="搜索" />
      <div className="omne-search-column">
        <form
          ref={form}
          className="omne-search-form"
          onSubmit={event => {
            event.preventDefault()
            search(latest.current)
          }}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={() => {
            composing.current = false
            searchAtRest()
          }}
        >
          <DirectorySearch
            label={ask.mode === 'regex' ? '一条正则' : '一个或几个词，用空格分开'}
            clearLabel={CLEAR}
            value={ask.text}
            maxLength={512}
            onChange={write}
          />
          <div className="omne-search-ways">
            <Segmented
              label="按词还是按正则"
              options={MODES}
              value={ask.mode}
              onValueChange={mode => choose({ mode })}
            />
            <label className="omne-search-option">
              <Checkbox
                checked={ask.onlyMine}
                onCheckedChange={checked => choose({ onlyMine: checked === true })}
              />
              只看我说的
            </label>
            <label className="omne-search-option">
              <Checkbox
                checked={ask.caseSensitive}
                onCheckedChange={checked => choose({ caseSensitive: checked === true })}
              />
              区分大小写
            </label>
            {workspaceChoice?.(ask.workspace, workspace => choose({ workspace }))}
          </div>
          {view.kind === 'refused' ? <InlineNotice tone="neutral">{view.text}</InlineNotice> : null}
        </form>
        {view.kind === 'searching' ? <LoadingState label="正在搜……" /> : null}
        <GlideMenu>
          <TitledSessions view={titled} now={now} onOpen={onOpenSession} />
          {groupsOf(hits).map(group => (
            <SessionHits
              key={group.session}
              group={group}
              name={nameOf(group.session)}
              now={now}
              onOpen={onOpen}
            />
          ))}
        </GlideMenu>
        {listed === null ? null : (
          <ListedEnd
            listed={listed}
            titled={byTitle}
            more={() => void store.more(tenant)}
            clear={clear}
          />
        )}
        {listed === null || listed.unplaced === 0 ? null : (
          <p className="omne-search-note">{unplacedText(listed.unplaced)}</p>
        )}
      </div>
    </PageColumn>
  )
}

type Shown = Readonly<{ get(): boolean; subscribe(listener: () => void): () => void }>

type HostProps = Readonly<{
  store: HistorySearchStore
  titles: TitleSearchStore
  places: WorkspaceSelectionStore
  workspaces: SessionWorkspaces
  archived: ArchivedDirectory
  shown: Shown
  scope: string | undefined
  /** Called after the session of a hit was opened, with the entry to show in it; null: where it stands. */
  onShow: (session: string, entry: string | null) => void
}>

function useNames(
  driver: SessionDriver,
  store: HistorySearchStore,
  archived: ArchivedDirectory,
  tenant: string,
): (session: string) => Named | null {
  const { list } = useSyncExternalStore(driver.subscribe, driver.getState)
  const scan = useSyncExternalStore(
    useCallback((listener: () => void) => archived.subscribe(tenant, listener), [archived, tenant]),
    () => archived.read(tenant),
  )
  const view = useSyncExternalStore(
    useCallback((listener: () => void) => store.subscribe(tenant, listener), [store, tenant]),
    () => store.read(tenant),
  )
  const open = shownBy(list)?.sessions ?? []
  const openOne = (session: string) => open.find(known => known.session === session)
  const hits = view.kind === 'idle' ? [] : view.hits
  const unknown = hits.some(hit => openOne(hit.session) === undefined)
  useEffect(() => {
    if (unknown && list.kind === 'read' && scan?.after !== list.page)
      archived.scan(tenant, list.page)
  }, [unknown, list, scan, archived, tenant])
  return session => {
    const item = openOne(session)
    if (item !== undefined) return { name: sessionName(item), archived: false }
    const gone = scan?.kind === 'read' ? scan.rows.get(session) : undefined
    return gone === undefined ? null : { name: sessionName(gone), archived: true }
  }
}

function Hosted({
  driver,
  store,
  titles,
  places,
  archived,
  shown,
  tenant,
  onShow,
}: HostProps & { driver: SessionDriver; tenant: string }) {
  const nameOf = useNames(driver, store, archived, tenant)
  const { inUse } = useSyncExternalStore(driver.subscribe, driver.getState)
  const onScreen = useSyncExternalStore(
    useCallback((listener: () => void) => shown.subscribe(listener), [shown]),
    () => shown.get(),
  )
  return (
    <HistorySearchPage
      store={store}
      titles={titles}
      tenant={tenant}
      nameOf={nameOf}
      shown={onScreen}
      onOpen={hit => {
        driver.openSession(hit.session)
        onShow(hit.session, hit.position)
      }}
      onOpenSession={session => {
        driver.openSession(session)
        onShow(session, null)
      }}
      workspaceChoice={(narrowed, onNarrow) => (
        <ListWorkspace
          store={places}
          tenant={tenant}
          inUse={inUse}
          narrowed={narrowed}
          onNarrow={onNarrow}
          label="搜哪个工作区的会话"
        />
      )}
    />
  )
}

/** The search page as the shell mounts it: it opens the session of a hit through the workspace. */
export function HistorySearch(props: HostProps) {
  const handle = useSession(props.workspaces, props.scope)
  if (handle.kind !== 'ready' || props.scope === undefined) return <div className="omne-search" />
  return <Hosted {...props} driver={handle.driver} tenant={props.scope} />
}
