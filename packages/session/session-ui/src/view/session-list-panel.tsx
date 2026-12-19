import {
  ActionTooltip,
  AddIcon,
  Ago,
  Button,
  GlideMenu,
  InlineNotice,
  LoadingState,
  Segmented,
  StateWord,
  useAgeClock,
  type StateLabel,
  RetryIcon,
  useMotionCue,
  useReducedMotion,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { SessionDriver } from '../model/session-driver.ts'
import {
  arrange,
  relationOf,
  sessionName,
  shownBy,
  type ListedSession,
  type ListPage,
  type Relation,
  type RelationFilter,
  type SessionList,
} from '../model/session-list.ts'
import type { SessionWorkspaces } from '../model/session-workspaces.ts'
import type { DefinitionChoiceStore } from '../model/definition-choice.ts'
import type { WorkspaceSelectionStore } from '../model/workspace-selection.ts'
import { ReadOnEnd } from './read-on-end.tsx'
import { useNewSessionDefinition } from './definition-choice.tsx'
import { useNewSessionWorkspace } from './workspace-selection.tsx'
import { useSession } from './use-session.ts'
import { sessionList, sessionListItem, sessionListNew } from '../parts.ts'
import { PartDrawContext } from './part-draw.ts'
import { ComposerKeysContext } from './composer.tsx'

export type SessionListPanelProps = Readonly<{
  workspaces: SessionWorkspaces
  places: WorkspaceSelectionStore
  definitions: DefinitionChoiceStore
  scope: string | undefined
  onShow: () => void
  /** Whether the conversation page is on show; without it, it always is. */
  conversationShown?: Readonly<{ get(): boolean; subscribe(listener: () => void): () => void }>
}>

type ConversationShown = NonNullable<SessionListPanelProps['conversationShown']>

const ALWAYS_SHOWN: ConversationShown = { get: () => true, subscribe: () => () => undefined }

export function SessionListPanel({
  workspaces,
  places,
  definitions,
  scope,
  onShow,
  conversationShown = ALWAYS_SHOWN,
}: SessionListPanelProps) {
  const handle = useSession(workspaces, scope)
  if (handle.kind !== 'ready' || scope === undefined)
    return <div className="omne-session-sidebar" />
  return (
    <Panel
      driver={handle.driver}
      places={places}
      definitions={definitions}
      tenant={scope}
      onShow={onShow}
      shown={conversationShown}
    />
  )
}

export function SessionListRail({
  workspaces,
  scope,
  onShow,
}: Pick<SessionListPanelProps, 'workspaces' | 'scope'> & { readonly onShow: () => void }) {
  const handle = useSession(workspaces, scope)
  const key = useContext(ComposerKeysContext)?.keyOf('session.new') ?? null
  const driver = handle.kind === 'ready' ? handle.driver : null
  return (
    <ActionTooltip label={key === null ? '新建会话' : `新建会话（${key}）`} side="right">
      <Button
        variant="ghost"
        size="icon"
        aria-label="新建会话"
        className="omne-sessions-new-rail"
        {...sessionListNew.props}
        disabled={driver === null}
        onClick={() => {
          driver?.createSession()
          onShow()
        }}
      >
        <AddIcon aria-hidden="true" />
      </Button>
    </ActionTooltip>
  )
}

function Panel({
  driver,
  places,
  definitions,
  tenant,
  onShow,
  shown,
}: {
  readonly driver: SessionDriver
  readonly places: WorkspaceSelectionStore
  readonly definitions: DefinitionChoiceStore
  readonly tenant: string
  readonly onShow: () => void
  readonly shown: ConversationShown
}) {
  const { session: state, list } = useSyncExternalStore(driver.subscribe, driver.getState)
  // The current session is the sidebar's one selection only while its page is on show (DT-42).
  const conversation = useSyncExternalStore(
    useCallback((listener: () => void) => shown.subscribe(listener), [shown]),
    () => shown.get(),
  )
  const open = state.kind === 'open' || state.kind === 'unavailable' ? state.session : null
  const current = conversation ? open : null
  const place = useNewSessionWorkspace(places, tenant)
  const agent = useNewSessionDefinition(definitions, tenant)
  return (
    <div className="omne-session-sidebar" {...sessionList.props}>
      <div className="omne-sessions-new-row">
        <Button
          variant="ghost"
          className="omne-sessions-new"
          {...sessionListNew.props}
          disabled={state.kind === 'creating'}
          onClick={() => {
            driver.createSession({
              ...(agent.definition === undefined ? {} : { definition: agent.definition }),
              ...(place.resource === undefined ? {} : { resource: place.resource }),
            })
            onShow()
          }}
        >
          <AddIcon aria-hidden="true" />
          <span>新建会话</span>
          {agent.name === null ? null : (
            <span className="omne-sessions-new-agent" aria-hidden="true">
              {agent.name}
            </span>
          )}
          {place.place === null ? null : (
            <span className="omne-sessions-new-place" aria-hidden="true">
              {place.place}
            </span>
          )}
        </Button>
        {agent.picker}
        {place.picker}
      </div>
      <SessionListView
        list={list}
        current={current}
        onOpen={session => {
          driver.openSession(session)
          onShow()
        }}
        driver={driver}
      />
    </div>
  )
}

// A normal session says nothing: only these two ask for a word, and replying is the figure's to show.
export const LIFECYCLE: Readonly<Partial<Record<ListedSession['lifecycle'], StateLabel>>> = {
  initializing: 'initializing',
  frozen: 'frozen',
}

const RELATION: Readonly<Partial<Record<Relation, string>>> = {
  child: '子会话',
  handoff: '交接而来',
}
const RELATIONS: readonly { value: RelationFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'main', label: '主会话' },
  { value: 'child', label: '子会话' },
  { value: 'handoff', label: '交接而来' },
]
const RELATION_NAME: Readonly<Record<RelationFilter, string>> = {
  all: '会话',
  main: '主会话',
  child: '子会话',
  handoff: '交接而来的会话',
}

function SessionRow({
  item,
  level,
  now,
  current,
  arriving,
  onNode,
  onOpen,
}: {
  readonly item: ListedSession
  readonly level: number
  readonly now: number
  readonly current: boolean
  readonly arriving: boolean
  readonly onNode: (node: HTMLLIElement | null) => void
  readonly onOpen: () => void
}) {
  const node = useRef<HTMLLIElement | null>(null)
  const reduced = useReducedMotion()
  useMotionCue(node, item.session, { kind: 'content', initial: arriving, disabled: !reduced })
  const lifecycle = LIFECYCLE[item.lifecycle]
  const at = item.lastActivityAt
  const marks = [
    RELATION[relationOf(item)],
    item.attendance === 'unattended' ? '无人值守' : undefined,
  ].filter(mark => mark !== undefined)
  const drawer = useContext(PartDrawContext)
  const row = () => (
    <button
      type="button"
      className="omne-session-item"
      {...sessionListItem.props}
      data-glide-row=""
      data-control="row"
      data-selected={current}
      aria-current={current ? 'true' : undefined}
      onClick={onOpen}
    >
      <span className="omne-session-item-title">{sessionName(item)}</span>
      {at === null && lifecycle === undefined && marks.length === 0 ? null : (
        <span className="omne-session-item-meta">
          {at === null ? null : <Ago at={encodeInstant(at)} now={now} />}
          {lifecycle === undefined ? null : <StateWord state={lifecycle} />}
          {marks.map(mark => (
            <span key={mark}>{mark}</span>
          ))}
        </span>
      )}
    </button>
  )
  return (
    <li
      ref={element => {
        node.current = element
        onNode(element)
      }}
      data-level={level}
      data-arriving={arriving || undefined}
      style={{ paddingInlineStart: `calc(${String(level)} * var(--omne-space-block))` }}
    >
      {drawer === null
        ? row()
        : sessionListItem.draw(drawer, row, { title: sessionName(item), selected: current })}
    </li>
  )
}

// With rows on screen, reading the first page again after an activity draws nothing: only the first read and a read
// the person asked for are loading states, and only once the read has taken longer than an entrance.
function ListState({
  list,
  driver,
}: {
  readonly list: SessionList
  readonly driver: SessionDriver
}) {
  switch (list.kind) {
    case 'unread':
      return null
    case 'reading':
      return list.shown === null || list.cursor !== null ? (
        <LoadingState label="正在读会话列表……" />
      ) : null
    case 'failed':
      return (
        <InlineNotice
          tone={list.retry ? 'caution' : 'neutral'}
          {...(list.retry
            ? { action: { label: '重试', onClick: () => driver.loadList(), icon: RetryIcon } }
            : {})}
        >
          {list.notice.text}
        </InlineNotice>
      )
    case 'read':
      return null
  }
}

function ListEnd({
  list,
  shown,
  driver,
}: {
  readonly list: SessionList
  readonly shown: ListPage | null
  readonly driver: SessionDriver
}) {
  const partial = shown?.completeness === 'partial'
  const page = list.kind === 'read' && list.page.next !== null ? list.page : null
  return (
    <>
      {partial ? (
        <div className="omne-sessions-end">
          <p className="omne-sessions-note">列表可能不全</p>
        </div>
      ) : null}
      <ReadOnEnd page={page} read={() => driver.loadMoreSessions()} />
    </>
  )
}

function useArriving(sessions: readonly string[]): ReadonlySet<string> {
  const key = sessions.join('\n')
  const [seen, setSeen] = useState<{ key: string; arriving: ReadonlySet<string> }>(() => ({
    key,
    arriving: new Set(),
  }))
  if (seen.key !== key) {
    const before = new Set(seen.key === '' ? [] : seen.key.split('\n'))
    const last = sessions.findLastIndex(session => before.has(session))
    const fresh = sessions.filter((session, at) => at < last && !before.has(session))
    setSeen({
      key,
      arriving: fresh.length === 0 ? seen.arriving : new Set([...seen.arriving, ...fresh]),
    })
  }
  return seen.arriving
}

function useMakeRoom(
  nodes: ReadonlyMap<string, HTMLElement>,
  arriving: ReadonlySet<string>,
  reduced: boolean,
): void {
  const made = useRef(arriving)
  useLayoutEffect(() => {
    const before = made.current
    made.current = arriving
    if (arriving === before || reduced) return
    for (const session of arriving) {
      if (before.has(session)) continue
      const row = nodes.get(session)
      const body = row?.querySelector<HTMLElement>('[data-glide-row]') ?? row
      if (body === undefined || typeof body.animate !== 'function') continue
      const style = getComputedStyle(body)
      const room = milliseconds(style.getPropertyValue('--omne-motion-layout'))
      const rise = milliseconds(style.getPropertyValue('--omne-motion-enter'))
      const easing = style.getPropertyValue('--omne-motion-ease-enter').trim()
      if (!(room > 0) || !(rise > 0) || easing === '') continue
      const open = { height: `${String(body.offsetHeight)}px`, paddingBlock: style.paddingBlock }
      body.animate(
        [
          {
            height: '0px',
            paddingBlock: '0px',
            opacity: 0,
            translate: '0 var(--omne-motion-travel)',
            easing,
          },
          {
            ...open,
            opacity: 0,
            translate: '0 var(--omne-motion-travel)',
            offset: room / (room + rise),
            easing,
          },
          { ...open, opacity: 1, translate: '0 0' },
        ],
        { duration: room + rise },
      )
    }
  }, [nodes, arriving, reduced])
}

function milliseconds(token: string): number {
  const value = token.trim()
  return Number.parseFloat(value) * (value.endsWith('ms') ? 1 : 1000)
}

export function SessionListView({
  list,
  current,
  onOpen,
  driver,
}: {
  readonly list: SessionList
  readonly current: string | null
  readonly onOpen: (session: string) => void
  readonly driver: SessionDriver
}) {
  const shown = shownBy(list)
  const sessions = shown?.sessions ?? []
  const [chosen, setRelation] = useState<RelationFilter>('all')
  const related = sessions.some(item => relationOf(item) !== 'main')
  const relation = related ? chosen : 'all'
  const rows = arrange(sessions, relation)
  const more = list.kind === 'read' && list.page.next !== null ? list.page : null
  useEffect(() => {
    if (relation !== 'all' && rows.length === 0 && more !== null) driver.loadMoreSessions()
  }, [driver, relation, rows.length, more])
  // One clock for the list, so every row's age is read against the same instant.
  const now = useAgeClock(rows.length > 0)
  const arriving = useArriving(sessions.map(item => item.session))
  const [nodes] = useState(() => new Map<string, HTMLElement>())
  const reduced = useReducedMotion()
  useMakeRoom(nodes, arriving, reduced)
  return (
    <nav className="omne-sessions" aria-label="会话列表">
      {related ? (
        <Segmented
          value={relation}
          onValueChange={setRelation}
          options={RELATIONS}
          label="按关系看"
        />
      ) : null}
      {rows.length === 0 ? null : (
        <GlideMenu>
          <ul className="omne-session-items">
            {rows.map(({ item, level }) => (
              <SessionRow
                key={item.session}
                item={item}
                level={level}
                now={now}
                current={item.session === current}
                arriving={arriving.has(item.session)}
                onNode={element => {
                  if (element === null) nodes.delete(item.session)
                  else nodes.set(item.session, element)
                }}
                onOpen={() => onOpen(item.session)}
              />
            ))}
          </ul>
        </GlideMenu>
      )}
      {sessions.length > 0 && rows.length === 0 && list.kind === 'read' && more === null ? (
        <p className="omne-sessions-note">
          读完了 {sessions.length} 个会话，没有{RELATION_NAME[relation]}。
        </p>
      ) : null}
      <ListState list={list} driver={driver} />
      <ListEnd list={list} shown={shown} driver={driver} />
    </nav>
  )
}
