import {
  Ago,
  EntityKindIcon,
  GlideMenu,
  ListReadingRow,
  LoadingState,
  StateWord,
  useAgeClock,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  SESSION_KIND,
  paperRow,
  pickable,
  readThrough,
  type ArchivedDirectory,
  type PaperElementSubject,
  type PaperFrame,
  type PaperPickerSubject,
  type PaperRow,
} from '../model/paper.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import { sessionName, type ListedSession } from '../model/session-list.ts'
import type { SessionWorkspaces } from '../model/session-workspaces.ts'
import { sessionPaperItem, sessionPaperPick } from '../parts.ts'
import { LIFECYCLE } from './session-list-panel.tsx'
import { useDriver } from './use-driver.ts'
import { useSession } from './use-session.ts'

const PICKS = 6

function Said({ children }: { readonly children: ReactNode }) {
  return (
    <p className="omne-paper-said" {...sessionPaperItem.props}>
      {children}
    </p>
  )
}

const lifecycleOf = (item: ListedSession) => LIFECYCLE[item.lifecycle]

function stateOf(item: ListedSession, archived: boolean): ReactNode {
  const lifecycle = lifecycleOf(item)
  if (lifecycle === undefined && !archived) return undefined
  return (
    <>
      {lifecycle === undefined ? null : <StateWord state={lifecycle} />}
      {archived ? <span>已归档</span> : null}
    </>
  )
}

// On the sheet and in a pile the row opens the session; in the search the row is the search's own.
function Row({
  item,
  archived,
  frame,
  onOpen,
}: {
  readonly item: ListedSession
  readonly archived: boolean
  readonly frame: PaperFrame
  readonly onOpen: (session: string) => void
}) {
  const at = item.lastActivityAt
  const now = useAgeClock(at !== null)
  const state = stateOf(item, archived)
  const age = at === null ? undefined : <Ago at={encodeInstant(at)} now={now} />
  if (frame === 'search')
    return (
      <div className="omne-paper-line" data-frame={frame} {...sessionPaperItem.props}>
        <span className="omne-session-item-title">{sessionName(item)}</span>
        <span className="omne-session-item-meta">
          {age}
          {state}
        </span>
      </div>
    )
  return (
    <ListReadingRow
      className="omne-paper-session"
      data-frame={frame}
      {...sessionPaperItem.props}
      mark={<EntityKindIcon kind="conversation" />}
      title={sessionName(item)}
      {...(state === undefined ? {} : { facts: state })}
      {...(age === undefined ? {} : { time: age })}
      onSelect={() => onOpen(item.session)}
    />
  )
}

type Directory = Readonly<{
  driver: SessionDriver
  tenant: string
  archived: ArchivedDirectory
}>

/** The row of the directory a session stands on, and the reads the directory still owes it. */
function usePaperRow({ driver, tenant, archived }: Directory, session: string): PaperRow {
  const list = useDriver(driver, state => state.list)
  const scan = useSyncExternalStore(
    useCallback((listener: () => void) => archived.subscribe(tenant, listener), [archived, tenant]),
    () => archived.read(tenant),
  )
  const [met, setMet] = useState<number | undefined>(() => readThrough(list))
  const since = met ?? readThrough(list)
  const { row, read } = paperRow(list, scan, session, since)
  useEffect(() => {
    if (met === undefined && since !== undefined) setMet(since)
  }, [met, since])
  useEffect(() => {
    if (read === 'more') driver.loadMoreSessions()
    if (read === 'archived' && list.kind === 'read') archived.scan(tenant, list.page)
    // Pages that miss at once read once: the first read turns the directory to reading for the rest.
    const now = driver.getState().list
    if (read === 'again' && paperRow(now, archived.read(tenant), session, since).read === 'again')
      driver.loadList()
  }, [read, driver, archived, tenant, list, session, since])
  return row
}

function DirectoryRow({
  subject,
  onOpen,
  ...directory
}: Directory & {
  readonly subject: PaperElementSubject
  readonly onOpen: (session: string) => void
}) {
  const row = usePaperRow(directory, subject.reference.ref)
  const { frame } = subject
  switch (row.kind) {
    case 'reading':
      return <LoadingState label="正在读这个会话……" />
    case 'unreadable':
      return <Said>读不到这个会话：它不在了，或你没有权限看。</Said>
    case 'unavailable':
      return <Said>现在读不到这个会话。</Said>
    case 'row':
      return <Row item={row.item} archived={row.archived} frame={frame} onOpen={onOpen} />
  }
}

/** A session on the paper: its row of the session directory, drawn for the frame it stands in. */
export function PaperSession({
  workspaces,
  archived,
  scope,
  subject,
  onOpen,
}: {
  readonly workspaces: SessionWorkspaces
  readonly archived: ArchivedDirectory
  readonly scope: string | undefined
  readonly subject: PaperElementSubject
  readonly onOpen: (session: string) => void
}) {
  const handle = useSession(workspaces, scope)
  if (handle.kind === 'unreadable') return <Said>现在读不到这个会话。</Said>
  if (handle.kind !== 'ready' || scope === undefined)
    return <LoadingState label="正在读这个会话……" />
  return (
    <DirectoryRow
      driver={handle.driver}
      tenant={scope}
      archived={archived}
      subject={subject}
      onOpen={onOpen}
    />
  )
}

function pickFacts(item: ListedSession, onSheet: boolean): ReactNode {
  const lifecycle = lifecycleOf(item)
  if (lifecycle === undefined && !onSheet) return undefined
  return (
    <>
      {lifecycle === undefined ? null : <StateWord state={lifecycle} />}
      {onSheet ? <span className="omne-paper-on-sheet">已在纸上</span> : null}
    </>
  )
}

function PickRow({
  item,
  now,
  onSheet,
  onPick,
}: {
  readonly item: ListedSession
  readonly now: number
  readonly onSheet: boolean
  readonly onPick: () => void
}) {
  const facts = pickFacts(item, onSheet)
  const at = item.lastActivityAt
  return (
    <ListReadingRow
      mark={<EntityKindIcon kind="conversation" />}
      title={sessionName(item)}
      {...(facts === undefined ? {} : { facts })}
      {...(at === null ? {} : { time: <Ago at={encodeInstant(at)} now={now} /> })}
      onSelect={onPick}
    />
  )
}

function Picks({
  driver,
  subject,
}: {
  readonly driver: SessionDriver
  readonly subject: PaperPickerSubject
}) {
  const list = useDriver(driver, state => state.list)
  const rows = pickable(list, subject.query, PICKS)
  const more = list.kind === 'read' && list.page.next !== null && rows.length < PICKS
  useEffect(() => {
    if (more) driver.loadMoreSessions()
  }, [more, driver, list])
  const now = useAgeClock(rows.length > 0)
  if (rows.length === 0) {
    if (list.kind === 'failed') return null
    if (list.kind !== 'read' || more) return <LoadingState label="正在读会话……" />
    const words = subject.query.trim()
    return (
      <p className="omne-paper-pick-none" {...sessionPaperPick.props}>
        {words === '' ? '还没有会话。' : `没有名字里有「${words}」的会话。`}
      </p>
    )
  }
  return (
    <GlideMenu>
      <ul className="omne-paper-picks" aria-label="会话" {...sessionPaperPick.props}>
        {rows.map(item => (
          <li key={item.session}>
            <PickRow
              item={item}
              now={now}
              onSheet={subject.onSheet({ kind: SESSION_KIND, ref: item.session })}
              onPick={() => subject.pick({ kind: SESSION_KIND, ref: item.session })}
            />
          </li>
        ))}
      </ul>
    </GlideMenu>
  )
}

/** The open sessions of the tenant a search can pick one of, by the words of their names. */
export function PaperPicker({
  workspaces,
  scope,
  subject,
}: {
  readonly workspaces: SessionWorkspaces
  readonly scope: string | undefined
  readonly subject: PaperPickerSubject
}) {
  const handle = useSession(workspaces, scope)
  if (handle.kind !== 'ready') return null
  return <Picks driver={handle.driver} subject={subject} />
}
