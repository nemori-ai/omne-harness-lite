import {
  Ago,
  Disclosure,
  EmptyState,
  IconButton,
  InlineNotice,
  Input,
  UndoIcon,
  useAgeClock,
  useArrival,
  ConversationIcon,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  archivedByText,
  type ArchiveStore,
  type ArchivedItem,
  type ArchivedView,
} from '../model/archive.ts'
import { sessionName } from '../model/session-list.ts'
import type { SessionWorkspaces } from '../model/session-workspaces.ts'
import { ReadOnEnd, scrollerOf } from './read-on-end.tsx'
import { useSession } from './use-session.ts'
import { sessionArchived, sessionArchivedItem } from '../parts.ts'

type Props = Readonly<{ store: ArchiveStore; workspaces: SessionWorkspaces; tenant: string }>

// After a change the list of sessions not archived is read again, so a session is in one list.
export function useReloadList(workspaces: SessionWorkspaces, tenant: string) {
  const handle = useSession(workspaces, tenant)
  return () => {
    if (handle.kind === 'ready') handle.driver.loadList()
  }
}

function ArchivedRow({
  item,
  now,
  onUnarchive,
}: {
  readonly item: ArchivedItem
  readonly now: number
  readonly onUnarchive: () => void
}) {
  const by = archivedByText(item)
  return (
    <li className="omne-archived-row" {...sessionArchivedItem.props}>
      <span className="omne-archived-text">
        <span className="omne-archived-title">{sessionName(item)}</span>
        <span className="omne-archived-meta">
          {item.archivedAt === null ? null : <Ago at={encodeInstant(item.archivedAt)} now={now} />}
          {by === null ? null : <span>{by}</span>}
        </span>
      </span>
      <IconButton label="撤销归档" size="icon-compact" onClick={onUnarchive}>
        <UndoIcon aria-hidden="true" />
      </IconButton>
    </li>
  )
}

/** What an unarchive answered: shown once, under its row, or where the row was once the row has left the list. */
type Said = Readonly<{ session: string; at: number; text: string | null }>

export function Receipt({ text }: { readonly text: string }) {
  const node = useRef<HTMLLIElement>(null)
  useArrival(node)
  return (
    <li ref={node} role="status" className="omne-archived-receipt">
      {text}
    </li>
  )
}

function ArchivedRows({
  rows,
  said,
  onUnarchive,
}: {
  readonly rows: readonly ArchivedItem[]
  readonly said: Said | null
  readonly onUnarchive: (item: ArchivedItem, at: number) => void
}) {
  const now = useAgeClock(rows.length > 0)
  const shown = rows.map((item, at) => (
    <Fragment key={item.session}>
      <ArchivedRow item={item} now={now} onUnarchive={() => onUnarchive(item, at)} />
      {said?.session === item.session && said.text !== null ? <Receipt text={said.text} /> : null}
    </Fragment>
  ))
  if (said !== null && said.text !== null && !rows.some(item => item.session === said.session))
    shown.splice(Math.min(said.at, shown.length), 0, <Receipt key="receipt" text={said.text} />)
  return <ul className="omne-archived-rows">{shown}</ul>
}

function ArchivedList({
  view,
  said,
  onUnarchive,
  onMore,
}: {
  readonly view: ArchivedView
  readonly said: Said | null
  readonly onUnarchive: (item: ArchivedItem, at: number) => void
  readonly onMore: () => void
}) {
  if (view.kind === 'unread') return null
  if (view.kind === 'unreadable')
    return <InlineNotice tone="neutral">已归档的会话暂时读不到。</InlineNotice>
  const { sessions, next, completeness } = view.page
  return (
    <>
      {sessions.length > 0 || said !== null ? (
        <ArchivedRows rows={sessions} said={said} onUnarchive={onUnarchive} />
      ) : null}
      {sessions.length === 0 ? (
        <EmptyState icon={ConversationIcon} title="没有已归档的会话。" />
      ) : null}
      {completeness === 'partial' ? (
        <div className="omne-archived-end">
          <p className="omne-archived-note">列表可能不全</p>
        </div>
      ) : null}
      <ReadOnEnd page={next === null ? null : view.page} read={onMore} />
    </>
  )
}

const NO_ROWS: readonly ArchivedItem[] = []
const ROW = '.omne-archived-row'

/** When the row the focus is on leaves the list, whoever withdrew it, the focus goes to the row now in its place, or else to the heading. */
function useFocusKept(section: React.RefObject<HTMLElement | null>, view: ArchivedView) {
  const rows = view.kind === 'listed' ? view.page.sessions : NO_ROWS
  const drawn = useRef(rows)
  const held = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    const at = drawn.current.findIndex(item => item.session === held.current)
    drawn.current = rows
    if (at === -1 || rows.some(item => item.session === held.current)) return
    held.current = undefined
    const left = section.current?.querySelectorAll<HTMLElement>(`${ROW} button`) ?? []
    const heading = section.current?.querySelector('button')
    ;(left[Math.min(at, left.length - 1)] ?? heading)?.focus({ preventScroll: true })
  }, [rows, section])
  return {
    onFocus: ({ currentTarget, target }: React.FocusEvent) => {
      const at = [...currentTarget.querySelectorAll(ROW)].findIndex(row => row.contains(target))
      held.current = drawn.current[at]?.session
    },
    // Not told of an element that is taken away: what is held is then the row that left. A window that loses
    // its own focus keeps the element it will give the focus back to.
    onBlur: ({ target }: React.FocusEvent) => {
      if (document.activeElement !== target) held.current = undefined
    },
  }
}

/** Finding by title is offered once there are more rows than a glance takes in, or a find is under way. */
const FIND_FROM = 6

function findWorth(view: ArchivedView, title: string): boolean {
  if (title !== '' || (view.kind !== 'unread' && view.title !== '')) return true
  return (
    view.kind === 'listed' && (view.page.next !== null || view.page.sessions.length >= FIND_FROM)
  )
}

/** The section in the scroller's view: its top when it is taller than the view, else its whole. */
function inView(section: HTMLElement): void {
  const scroller = scrollerOf(section)
  const port = scroller?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight }
  const box = section.getBoundingClientRect()
  if (box.top >= port.top && box.bottom <= port.bottom) return
  section.scrollIntoView({ block: box.height > port.bottom - port.top ? 'start' : 'end' })
}

export function ArchivedSessions({ store, workspaces, tenant }: Props) {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, listener),
    [store, tenant],
  )
  const view = useSyncExternalStore(subscribe, () => store.read(tenant))
  const reload = useReloadList(workspaces, tenant)
  const [title, setTitle] = useState('')
  const [said, say] = useState<Said | null>(null)
  const section = useRef<HTMLElement>(null)
  const opened = useRef(false)
  const [isOpen, setOpen] = useState(false)
  useEffect(() => (isOpen ? store.open(tenant) : undefined), [isOpen, store, tenant])
  const focus = useFocusKept(section, view)
  // Once opened and read, what it opened is brought into the sidebar's view, not left below its fold (W1 j02-11).
  useEffect(() => {
    if (!opened.current || view.kind === 'unread' || section.current === null) return
    opened.current = false
    inView(section.current)
  }, [view])
  return (
    <section
      ref={section}
      className="omne-archived"
      aria-label="已归档的会话"
      {...sessionArchived.props}
      {...focus}
    >
      <Disclosure
        label="已归档"
        onOpenChange={open => {
          setOpen(open)
          if (!open) return
          opened.current = true
          say(null)
          void store.load(tenant, title)
        }}
      >
        {findWorth(view, title) ? (
          <form
            className="omne-archived-find"
            onSubmit={event => {
              event.preventDefault()
              say(null)
              void store.load(tenant, title)
            }}
          >
            <Input
              aria-label="按标题里的字找"
              placeholder="按标题里的字找"
              value={title}
              maxLength={200}
              onChange={event => setTitle(event.target.value)}
            />
          </form>
        ) : null}
        <ArchivedList
          view={view}
          said={said}
          onUnarchive={(item, at) =>
            void store.unarchive(tenant, item.session).then(text => {
              say({ session: item.session, at, text })
              reload()
            })
          }
          onMore={() => void store.more(tenant)}
        />
      </Disclosure>
    </section>
  )
}
