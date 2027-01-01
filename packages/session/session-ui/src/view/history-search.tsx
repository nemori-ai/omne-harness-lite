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
import { Fragment, useCallback, useSyncExternalStore, type ReactNode } from 'react'
import {
  CLOSEST,
  groupsOf,
  incompleteText,
  indexText,
  nowhereText,
  REWORDING,
  REWORDING_FAILED,
  rewordedText,
  MEANING_TEXT,
  REREAD_TEXT,
  unplacedText,
  type HistorySearchStore,
  type HitGroup,
  type Reread,
  type Reworded,
  type SearchAsk,
  type SearchHit,
  type SearchView,
} from '../model/history-search.ts'
import { shownSnippet } from '../model/search-snippet.ts'
import { sessionName } from '../model/session-list.ts'
import type { SessionWorkspaces } from '../model/session-workspaces.ts'
import type { Titled, TitledView, TitleSearchStore } from '../model/title-search.ts'
import type { WorkspaceSelectionStore } from '../model/workspace-selection.ts'
import { ReadOnEnd } from './read-on-end.tsx'
import { ListWorkspace } from './session-list-workspace.tsx'
import { AGENT_NAME } from './side-frame.tsx'
import { useDriver } from './use-driver.ts'
import { useSearchForm } from './use-search-form.ts'
import { useSession } from './use-session.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import { sessionSearch, sessionSearchHit } from '../parts.ts'

type Listed = Extract<SearchView, { kind: 'listed' }>

type Props = Readonly<{
  store: HistorySearchStore
  titles: TitleSearchStore
  tenant: string
  onOpen: (hit: SearchHit) => void
  onOpenSession: (session: string) => void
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
  { value: 'closest', label: '最相关' },
  { value: 'words', label: '最新' },
  { value: 'regex', label: '正则' },
] as const
const FIELD: Readonly<Record<SearchAsk['mode'], string>> = {
  closest: '想找什么，几个词或一句话',
  words: '一个或几个词，都要有，用空格分开',
  regex: '一条正则',
}
const CLEAR = '清除搜索'
const TRY_CLOSEST = '换成「最相关」，不必每个词都对上。'
const CLOSEST_END = `只列最相关的 ${String(CLOSEST)} 条。要逐条看全，换成「最新」。`
const FIRST = 3

const whoOf = ({ kind, part }: SearchHit): string => {
  if (part === 'thinking') return '想的'
  return part === 'call' ? '调用工具' : KIND[kind]
}

function HitRow({ hit, now, onOpen }: { hit: SearchHit; now: number; onOpen: () => void }) {
  const { before, match, after, rest = [] } = shownSnippet(hit.snippet)
  return (
    <li>
      <ListReadingRow
        {...sessionSearchHit.props}
        mark={<ConversationIcon aria-hidden="true" />}
        title={
          <span className="omne-search-snippet">
            {before}
            {[{ match, after }, ...rest].map((piece, at) => (
              <Fragment key={at}>
                <mark>{piece.match}</mark>
                {piece.after}
              </Fragment>
            ))}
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

function SessionHits({ group: { session, hits }, ...rows }: RowsProps & { group: HitGroup }) {
  const rest = hits.slice(FIRST)
  const { title, archived } = hits[0]!
  // A server that does not say what a session is called leaves its number.
  const called = title === undefined ? session.slice(0, 8) : sessionName({ title })
  return (
    <section aria-label={called}>
      <h2 className="omne-search-session">
        {called}
        {archived === true ? ' · 已归档' : null}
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

/** Whether other words were looked for as well, and which. */
function RereadLine({ reread }: { reread: Reread }) {
  if (reread === null) return null
  if (reread === 'asked') return <LoadingState label={REREAD_TEXT.asked} />
  return <p className="omne-search-note">{REREAD_TEXT[reread]}</p>
}

function RewordedLine({ reworded }: { reworded: Reworded }) {
  if (reworded === null || reworded.length === 0) return null
  if (reworded === 'asked') return <LoadingState label={REWORDING} />
  if (reworded === 'failed') return <p className="omne-search-note">{REWORDING_FAILED}</p>
  return (
    <Disclosure label={rewordedText(reworded)} className="omne-search-detail">
      {reworded.join('、')}
    </Disclosure>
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
  titled: boolean
  more: () => void
  clear: () => void
}) {
  const { ask, hits, incomplete, next, reworded } = listed
  if (incomplete === null)
    return (
      <>
        {ask.mode !== 'closest' || hits.length < CLOSEST ? null : (
          <p className="omne-search-note">{CLOSEST_END}</p>
        )}
        {hits.length > 0 || titled || reworded === 'asked' ? null : (
          <EmptyState
            icon={SearchIcon}
            title={`没有匹配「${ask.text.trim()}」的记录。`}
            action={
              <IconButton label={CLEAR} variant="outline" onClick={clear}>
                <CloseIcon aria-hidden="true" />
              </IconButton>
            }
          />
        )}
        {ask.mode !== 'words' || hits.length > 0 ? null : (
          <p className="omne-search-note">{TRY_CLOSEST}</p>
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

/** The search over every session: those with the words in their title, then what was said, thought and done in each, the closest or the newest first. */
export function HistorySearchPage({
  store,
  titles,
  tenant,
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
  const { ask, write, choose, clear, form } = useSearchForm({ store, titles, tenant, shown })
  const hits = view.kind === 'idle' ? [] : view.hits
  const byTitle = titled.kind === 'listed' && titled.sessions.length > 0
  const now = useAgeClock(hits.length > 0 || byTitle)
  const listed = view.kind === 'listed' ? view : null
  return (
    <PageColumn className="omne-search" {...sessionSearch.props}>
      <PageHeader title="搜索" />
      <div className="omne-search-column">
        <form className="omne-search-form" {...form}>
          <DirectorySearch
            label={FIELD[ask.mode]}
            clearLabel={CLEAR}
            value={ask.text}
            maxLength={512}
            onChange={write}
          />
          <div className="omne-search-ways">
            <Segmented
              label="怎样找"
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
            {ask.mode === 'closest' ? null : (
              <label className="omne-search-option">
                <Checkbox
                  checked={ask.caseSensitive}
                  onCheckedChange={checked => choose({ caseSensitive: checked === true })}
                />
                区分大小写
              </label>
            )}
            {workspaceChoice?.(ask.workspace, workspace => choose({ workspace }))}
          </div>
          {view.kind === 'refused' ? <InlineNotice tone="neutral">{view.text}</InlineNotice> : null}
        </form>
        {view.kind === 'searching' ? <LoadingState label="正在搜……" /> : null}
        {listed === null ? null : <RewordedLine reworded={listed.reworded} />}
        {listed === null ? null : <RereadLine reread={listed.reread} />}
        {listed === null || listed.nowhere.length === 0 || hits.length === 0 ? null : (
          <p className="omne-search-note">{nowhereText(listed.nowhere)}</p>
        )}
        <GlideMenu>
          <TitledSessions view={titled} now={now} onOpen={onOpenSession} />
          {groupsOf(hits).map(group => (
            <SessionHits key={group.session} group={group} now={now} onOpen={onOpen} />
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
        {listed === null || listed.meaning === null ? null : (
          <p className="omne-search-note">{MEANING_TEXT[listed.meaning]}</p>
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
  shown: Shown
  scope: string | undefined
  /** Called after the session of a hit was opened, with the entry to show in it and the words it was found by; null: where it stands. */
  onShow: (session: string, entry: string | null, words?: readonly string[]) => void
}>

function Hosted({
  driver,
  store,
  titles,
  places,
  shown,
  tenant,
  onShow,
}: HostProps & { driver: SessionDriver; tenant: string }) {
  const inUse = useDriver(driver, state => state.inUse)
  const onScreen = useSyncExternalStore(
    useCallback((listener: () => void) => shown.subscribe(listener), [shown]),
    () => shown.get(),
  )
  return (
    <HistorySearchPage
      store={store}
      titles={titles}
      tenant={tenant}
      shown={onScreen}
      onOpen={hit => {
        driver.openSession(hit.session)
        const { match, rest = [] } = hit.snippet
        onShow(hit.session, hit.position, [match, ...rest.map(piece => piece.match)])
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

export function HistorySearch(props: HostProps) {
  const handle = useSession(props.workspaces, props.scope)
  if (handle.kind !== 'ready' || props.scope === undefined) return <div className="omne-search" />
  return <Hosted {...props} driver={handle.driver} tenant={props.scope} />
}
