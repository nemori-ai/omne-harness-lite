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
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  contentOf,
  incompleteText,
  indexText,
  type HistorySearchStore,
  type SearchAsk,
  type SearchHit,
  type SearchView,
} from '../model/history-search.ts'
import type { ArchivedDirectory } from '../model/paper.ts'
import { readableSnippet } from '../model/search-snippet.ts'
import { sessionName, shownBy } from '../model/session-list.ts'
import type { SessionWorkspaces } from '../model/session-workspaces.ts'
import { ReadOnEnd } from './read-on-end.tsx'
import { AGENT_NAME } from './side-frame.tsx'
import { useSession } from './use-session.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import { sessionSearch, sessionSearchHit } from '../parts.ts'

type Listed = Extract<SearchView, { kind: 'listed' }>

export type Named = Readonly<{ name: string; archived: boolean }>

type Props = Readonly<{
  store: HistorySearchStore
  tenant: string
  /** The name of a session the open or the archived list knows. */
  nameOf: (session: string) => Named | null
  onOpen: (hit: SearchHit) => void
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
const NOTHING_ASKED: SearchAsk = { text: '', mode: 'words', caseSensitive: false, onlyMine: false }

function HitRow({
  hit,
  name,
  now,
  onOpen,
}: {
  hit: SearchHit
  name: Named | null
  now: number
  onOpen: () => void
}) {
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
            {KIND[hit.kind]}
            {' · '}
            {name?.name ?? hit.session.slice(0, 8)}
            {hit.at === null ? null : (
              <>
                {' · '}
                <Ago at={encodeInstant(hit.at)} now={now} />
              </>
            )}
            {name?.archived === true ? ' · 已归档' : null}
          </>
        }
        onSelect={onOpen}
      />
    </li>
  )
}

/** The end of a page: none found says so as a list does, with 清除搜索; one not through says why, then 接着搜. */
function ListedEnd({
  listed,
  more,
  clear,
}: {
  listed: Listed
  more: () => void
  clear: () => void
}) {
  const { incomplete, next } = listed
  if (incomplete === null)
    return (
      <>
        {listed.hits.length > 0 ? null : (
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

/** The search over the history of every session, newest first: a list column on the reading measure. */
export function HistorySearchPage({ store, tenant, nameOf, onOpen, shown = false }: Props) {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, listener),
    [store, tenant],
  )
  const view = useSyncExternalStore(subscribe, () => store.read(tenant))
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
  const write = (text: string) => {
    const now = change({ text })
    if (text === '') void store.search(tenant, now)
  }
  const choose = (part: Partial<SearchAsk>) => {
    const now = change(part)
    if (contentOf(now) !== null) void store.search(tenant, now)
  }
  const clear = () => {
    write('')
    form.current?.querySelector('input')?.focus()
  }
  const hits = view.kind === 'idle' ? [] : view.hits
  const now = useAgeClock(hits.length > 0)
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
            void store.search(tenant, latest.current)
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
          </div>
          {view.kind === 'refused' ? <InlineNotice tone="neutral">{view.text}</InlineNotice> : null}
        </form>
        {view.kind === 'searching' ? <LoadingState label="正在搜……" /> : null}
        {hits.length === 0 ? null : (
          <GlideMenu>
            <ul className="omne-search-hits">
              {hits.map(hit => (
                <HitRow
                  key={`${hit.session}#${hit.position}`}
                  hit={hit}
                  name={nameOf(hit.session)}
                  now={now}
                  onOpen={() => onOpen(hit)}
                />
              ))}
            </ul>
          </GlideMenu>
        )}
        {listed === null ? null : (
          <ListedEnd listed={listed} more={() => void store.more(tenant)} clear={clear} />
        )}
      </div>
    </PageColumn>
  )
}

type Shown = Readonly<{ get(): boolean; subscribe(listener: () => void): () => void }>

type HostProps = Readonly<{
  store: HistorySearchStore
  workspaces: SessionWorkspaces
  archived: ArchivedDirectory
  shown: Shown
  scope: string | undefined
  /** Called after the session of a hit was opened, with the entry to show in it. */
  onShow: (session: string, entry: string) => void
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
  archived,
  shown,
  tenant,
  onShow,
}: HostProps & { driver: SessionDriver; tenant: string }) {
  const nameOf = useNames(driver, store, archived, tenant)
  const onScreen = useSyncExternalStore(
    useCallback((listener: () => void) => shown.subscribe(listener), [shown]),
    () => shown.get(),
  )
  return (
    <HistorySearchPage
      store={store}
      tenant={tenant}
      nameOf={nameOf}
      shown={onScreen}
      onOpen={hit => {
        driver.openSession(hit.session)
        onShow(hit.session, hit.position)
      }}
    />
  )
}

/** The search page as the shell mounts it: it opens the session of a hit through the workspace. */
export function HistorySearch(props: HostProps) {
  const handle = useSession(props.workspaces, props.scope)
  if (handle.kind !== 'ready' || props.scope === undefined) return <div className="omne-search" />
  return <Hosted {...props} driver={handle.driver} tenant={props.scope} />
}
