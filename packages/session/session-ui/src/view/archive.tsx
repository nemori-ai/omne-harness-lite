import {
  Ago,
  Disclosure,
  DropdownMenuItem,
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
function useReloadList(workspaces: SessionWorkspaces, tenant: string) {
  const handle = useSession(workspaces, tenant)
  return () => {
    if (handle.kind === 'ready') handle.driver.loadList()
  }
}

/** 「归档」 in the heading's `⋯`: it asks nothing and sends at once; what came of it is said once by the heading. */
export function ArchiveAction({
  store,
  workspaces,
  tenant,
  session,
  say,
}: Props & { session: string; say: (text: string) => void }) {
  const reload = useReloadList(workspaces, tenant)
  return (
    <DropdownMenuItem
      onSelect={() =>
        void store.archive(tenant, session).then(text => {
          if (text !== null) say(text)
          reload()
        })
      }
    >
      归档
    </DropdownMenuItem>
  )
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

function Receipt({ text }: { readonly text: string }) {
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
  const list = useRef<HTMLUListElement>(null)
  const placed = useRef<Said | null>(null)
  useLayoutEffect(() => {
    if (said === null || placed.current === said) return
    if (rows.some(item => item.session === said.session)) return
    placed.current = said
    const lost = document.activeElement === null || document.activeElement === document.body
    if (!lost) return
    const left = list.current?.querySelectorAll<HTMLElement>('.omne-archived-row button') ?? []
    const next = left[Math.min(said.at, left.length - 1)]
    const heading = list.current?.closest('.omne-archived')?.querySelector<HTMLElement>('button')
    ;(next ?? heading)?.focus({ preventScroll: true })
  }, [rows, said])
  const shown = rows.map((item, at) => (
    <Fragment key={item.session}>
      <ArchivedRow item={item} now={now} onUnarchive={() => onUnarchive(item, at)} />
      {said?.session === item.session && said.text !== null ? <Receipt text={said.text} /> : null}
    </Fragment>
  ))
  if (said !== null && said.text !== null && !rows.some(item => item.session === said.session))
    shown.splice(Math.min(said.at, shown.length), 0, <Receipt key="receipt" text={said.text} />)
  return (
    <ul ref={list} className="omne-archived-rows">
      {shown}
    </ul>
  )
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
    >
      <Disclosure
        label="已归档"
        onOpenChange={open => {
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
          onMore={() => {
            if (view.kind === 'listed') void store.load(tenant, view.title, true)
          }}
        />
      </Disclosure>
    </section>
  )
}
