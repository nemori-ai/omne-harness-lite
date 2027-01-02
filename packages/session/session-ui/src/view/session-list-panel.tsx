import {
  ActionTooltip,
  AddIcon,
  Button,
  formatInstant,
  formatRelative,
  GlideMenu,
  InlineNotice,
  LoadingState,
  StateWord,
  useAgeClock,
  type StateLabel,
  RetryIcon,
  useMotionCue,
  useReducedMotion,
  PinIcon,
  WorkMark,
} from '@omne-harness/ui-kit'
import {
  attachWhile,
  type BuiltInDrawing,
  type PartProps,
  type Reader,
} from '@omne-harness/shell-contract'
import { encodeInstant } from '@omne-harness/utc-instant'
import {
  Fragment,
  memo,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { SessionDriver } from '../model/session-driver.ts'
import {
  conversationsOf,
  sessionName,
  shownBy,
  workOf,
  type ListedSession,
  type ListPage,
  type SessionList,
} from '../model/session-list.ts'
import type { SessionPlaces } from '../model/session-place.ts'
import type { SessionWorkspaces } from '../model/session-workspaces.ts'
import type { SessionsWaiting } from '../model/sessions-waiting.ts'
import type { DefinitionChoiceStore } from '../model/definition-choice.ts'
import type { ResourceChoice } from '../model/session-resources.ts'
import { ListWorkspace, useNameOf, writtenName, type NameOf } from './session-list-workspace.tsx'
import { ReadOnEnd } from './read-on-end.tsx'
import { useNewSessionDefinition, useUsualDefinition } from './definition-choice.tsx'
import { useDriver } from './use-driver.ts'
import { usePlace } from './use-place.ts'
import { NewSessionPlace, useNewSessionPlace } from './new-session-place.tsx'
import type { PlacePicking } from './place-picker.tsx'
import { useSession } from './use-session.ts'
import { sessionList, sessionListItem, sessionListNew } from '../parts.ts'
import { PartDrawContext } from './part-draw.ts'
import { ComposerKeysContext } from './composer.tsx'
import { Receipt } from './archive.tsx'
import { useRowMenu, type AskRow, type RowVerbs } from './session-row-menu.tsx'

export type SessionListPanelProps = Readonly<{
  workspaces: SessionWorkspaces
  picking: PlacePicking
  choice: ResourceChoice
  definitions: DefinitionChoiceStore
  belonging?: SessionPlaces
  scope: string | undefined
  onShow: () => void
  /** Whether the conversation page is on show; without it, it always is. */
  conversationShown?: Readonly<{ get(): boolean; subscribe(listener: () => void): () => void }>
  waiting?: Reader<SessionsWaiting>
  verbs?: RowVerbs
  newChoices?: ReactNode
}>

type ConversationShown = NonNullable<SessionListPanelProps['conversationShown']>

const ALWAYS_SHOWN: ConversationShown = { get: () => true, subscribe: () => () => undefined }

const NOBODY: Reader<SessionsWaiting> = { get: () => undefined, subscribe: () => () => undefined }

const NOT_WAITING: ReadonlyMap<string, StateLabel> = new Map()

function useWaitingStates(
  waiting: Reader<SessionsWaiting>,
  tenant: string,
): ReadonlyMap<string, StateLabel> {
  return useSyncExternalStore(
    useCallback(
      (listener: () => void) =>
        attachWhile(waiting, source => {
          const stop = source.subscribe(tenant, listener)
          listener()
          return () => {
            stop()
            listener()
          }
        }),
      [waiting, tenant],
    ),
    () => waiting.get()?.states(tenant) ?? NOT_WAITING,
  )
}

export function SessionListPanel({
  workspaces,
  picking,
  choice,
  definitions,
  belonging,
  scope,
  onShow,
  conversationShown = ALWAYS_SHOWN,
  waiting = NOBODY,
  verbs,
  newChoices = null,
}: SessionListPanelProps) {
  const handle = useSession(workspaces, scope)
  if (handle.kind !== 'ready' || scope === undefined)
    return <div className="omne-session-sidebar" />
  return (
    <Panel
      driver={handle.driver}
      picking={picking}
      choice={choice}
      definitions={definitions}
      belonging={belonging}
      tenant={scope}
      onShow={onShow}
      shown={conversationShown}
      waiting={waiting}
      verbs={verbs}
      newChoices={newChoices}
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
  picking,
  choice,
  definitions,
  belonging,
  tenant,
  onShow,
  shown,
  waiting,
  verbs,
  newChoices,
}: {
  readonly verbs: RowVerbs | undefined
  readonly newChoices: ReactNode
  readonly driver: SessionDriver
  readonly picking: PlacePicking
  readonly choice: ResourceChoice
  readonly definitions: DefinitionChoiceStore
  readonly belonging: SessionPlaces | undefined
  readonly tenant: string
  readonly onShow: () => void
  readonly shown: ConversationShown
  readonly waiting: Reader<SessionsWaiting>
}) {
  const open = useDriver(driver, ({ session }) =>
    session.kind === 'open' || session.kind === 'unavailable' ? session.session : null,
  )
  const creating = useDriver(driver, ({ session }) => session.kind === 'creating')
  const list = useDriver(driver, state => state.list)
  const narrowed = useDriver(driver, state => state.narrowed)
  const inUse = useDriver(driver, state => state.inUse)
  // The current session is the sidebar's one selection only while its page is on show (DT-42).
  const conversation = useSyncExternalStore(
    useCallback((listener: () => void) => shown.subscribe(listener), [shown]),
    () => shown.get(),
  )
  const nameOf = useNameOf(picking.store, tenant)
  const belongs = usePlace(belonging, tenant, open, list.issued)
  const current = conversation ? (belongs?.conversation ?? open) : null
  const place = useNewSessionPlace(picking, tenant)
  const agent = useNewSessionDefinition(definitions, tenant)
  const usual = useUsualDefinition(definitions, tenant)
  const states = useWaitingStates(waiting, tenant)
  const openRow = useCallback(
    (session: string) => {
      driver.openSession(session)
      onShow()
    },
    [driver, onShow],
  )
  return (
    <div className="omne-session-sidebar" {...sessionList.props}>
      <div className="omne-sessions-new-row">
        <Button
          variant="ghost"
          className="omne-sessions-new"
          {...sessionListNew.props}
          disabled={creating}
          title={place?.hint}
          onClick={() => {
            driver.createSession(
              agent.definition === undefined ? {} : { definition: agent.definition },
            )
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
          {place === null ? null : (
            <span className="omne-sessions-new-place" aria-hidden="true">
              <span>{place.words}</span>
              {place.others === undefined ? null : ` ${place.others}`}
            </span>
          )}
        </Button>
        {agent.picker}
        <NewSessionPlace {...picking} tenant={tenant} choice={choice} />
        {newChoices}
      </div>
      <ListWorkspace
        store={picking.store}
        tenant={tenant}
        inUse={inUse}
        narrowed={narrowed?.workspace ?? null}
        onNarrow={workspace => driver.narrowList(workspace)}
      />
      <SessionListView
        list={narrowed?.list ?? list}
        nameOf={nameOf}
        current={current}
        usual={usual}
        waiting={states}
        onOpen={openRow}
        driver={driver}
        verbs={verbs}
        tenant={tenant}
      />
    </div>
  )
}

const ageOf = (item: ListedSession, now: number): string | null =>
  item.lastActivityAt === null ? null : formatRelative(encodeInstant(item.lastActivityAt), now)

// A normal session says nothing: only these two ask for a word, and replying is the figure's to show.
export const LIFECYCLE: Readonly<Partial<Record<ListedSession['lifecycle'], StateLabel>>> = {
  initializing: 'initializing',
  frozen: 'frozen',
}

/** The end of a row says only what is not usual, the most pressing one thing. */
function RowTail({
  item,
  usual,
  waiting,
}: {
  readonly item: ListedSession
  readonly usual: string | null
  readonly waiting: StateLabel | undefined
}) {
  const state = LIFECYCLE[item.lifecycle] ?? waiting
  if (state !== undefined) return <StateWord state={state} />
  if (item.attendance === 'unattended') return <span>无人值守</span>
  const with_ = item.definition
  return usual === null || with_ === undefined || with_ === usual ? null : <span>{with_}</span>
}

type RowNoteProps = Readonly<{
  workspace: string | undefined
  work: ReturnType<typeof workOf>
  age: string | null
}>

function RowNote({ workspace, work, age }: RowNoteProps) {
  if (workspace === undefined && work === null && age === null) return null
  return (
    <span className="omne-session-item-note">
      {workspace === undefined ? null : (
        <>
          <span className="omne-session-item-workspace">{workspace}</span>{' '}
        </>
      )}
      {work === null && age === null ? null : (
        <span className="omne-session-item-age">
          {work === null ? age : <WorkMark kind={work} />}
        </span>
      )}
    </span>
  )
}

type RowFaceProps = Readonly<{
  item: ListedSession
  usual: string | null
  waiting: StateLabel | undefined
  age: string | null
  current: boolean
  onOpen: (session: string) => void
  asked: boolean
  onAsk: AskRow | undefined
  nameOf: NameOf
  name?: PartProps | undefined
}>

const RowFace = memo(function RowFace({
  item,
  usual,
  waiting,
  age,
  current,
  onOpen,
  asked,
  onAsk,
  nameOf,
  name,
}: RowFaceProps) {
  const main = item.workspaces?.[0]
  const at = item.lastActivityAt === null ? null : encodeInstant(item.lastActivityAt)
  return (
    <button
      type="button"
      className="omne-session-item"
      {...name}
      data-glide-row=""
      data-control="row"
      data-selected={current}
      aria-current={current ? 'true' : undefined}
      {...(at === null ? {} : { title: formatInstant(at) || at })}
      data-asked={asked || undefined}
      onClick={() => onOpen(item.session)}
      {...(onAsk === undefined ? {} : { onContextMenu: event => onAsk(item, event) })}
    >
      <span className="omne-session-item-words">
        <span className="omne-session-item-title">{sessionName(item)}</span>
        <RowNote
          workspace={main === undefined ? undefined : nameOf(main)}
          work={waiting === undefined ? workOf(item) : null}
          age={age}
        />
      </span>
      <span className="omne-session-item-tail">
        <RowTail item={item} usual={usual} waiting={waiting} />
      </span>
      {item.pinned === true ? (
        <>
          <PinIcon className="omne-session-item-pin" />
          <span className="sr-only">已置顶</span>
        </>
      ) : null}
    </button>
  )
})

function SessionRow({
  arriving,
  nodes,
  field,
  ...face
}: RowFaceProps &
  Readonly<{ arriving: boolean; nodes: Map<string, HTMLElement>; field: ReactNode }>) {
  const { item, current } = face
  const node = useRef<HTMLLIElement | null>(null)
  const reduced = useReducedMotion()
  useMotionCue(node, item.session, { kind: 'content', initial: arriving, disabled: !reduced })
  const drawer = useContext(PartDrawContext)
  const row: BuiltInDrawing = name => <RowFace {...face} name={name} />
  const drawn = () =>
    drawer === null
      ? row(sessionListItem.props)
      : sessionListItem.draw(
          drawer,
          row,
          { title: sessionName(item), selected: current },
          { 'data-selected': current },
        )
  return (
    <li
      ref={element => {
        node.current = element
        if (element === null) nodes.delete(item.session)
        else nodes.set(item.session, element)
      }}
      data-arriving={arriving || undefined}
      data-pinned={item.pinned || undefined}
    >
      {field === null ? (
        drawn()
      ) : (
        <div className="omne-session-item-naming">
          {row()}
          {field}
        </div>
      )}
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
      return list.shown === null || (list.cursor !== null && !('unasked' in list)) ? (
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
  usual = null,
  waiting = NOT_WAITING,
  onOpen,
  driver,
  verbs,
  tenant,
  nameOf = writtenName,
}: {
  readonly verbs?: RowVerbs | undefined
  readonly tenant?: string
  readonly nameOf?: NameOf
  readonly list: SessionList
  readonly current: string | null
  readonly usual?: string | null
  readonly waiting?: ReadonlyMap<string, StateLabel>
  readonly onOpen: (session: string) => void
  readonly driver: SessionDriver
}) {
  const shown = shownBy(list)
  const sessions = conversationsOf(shown?.sessions ?? [])
  const now = useAgeClock(sessions.length > 0)
  const arriving = useArriving(sessions.map(item => item.session))
  const [nodes] = useState(() => new Map<string, HTMLElement>())
  const reduced = useReducedMotion()
  useMakeRoom(nodes, arriving, reduced)
  const rowOf = useCallback(
    (session: string) => nodes.get(session)?.querySelector<HTMLElement>('[data-glide-row]'),
    [nodes],
  )
  const menu = useRowMenu(verbs, { tenant, sessions }, () => driver.loadList(), rowOf)
  const { said } = menu
  const receipt = said === null ? null : <Receipt key="receipt" text={said.text} />
  const rows = sessions.map(item => (
    <Fragment key={item.session}>
      <SessionRow
        item={item}
        usual={usual}
        waiting={waiting.get(item.session)}
        age={ageOf(item, now)}
        current={item.session === current}
        arriving={arriving.has(item.session)}
        nodes={nodes}
        onOpen={onOpen}
        asked={menu.asked === item.session}
        onAsk={menu.ask}
        nameOf={nameOf}
        field={menu.field(item)}
      />
      {said?.session === item.session ? receipt : null}
    </Fragment>
  ))
  if (said !== null && !sessions.some(item => item.session === said.session))
    rows.splice(said.index, 0, <Fragment key="receipt">{receipt}</Fragment>)
  return (
    <nav className="omne-sessions" aria-label="会话列表">
      {rows.length === 0 ? null : (
        <GlideMenu>
          <ul className="omne-session-items">{rows}</ul>
        </GlideMenu>
      )}
      <ListState list={list} driver={driver} />
      <ListEnd list={list} shown={shown} driver={driver} />
      {menu.menu}
    </nav>
  )
}
