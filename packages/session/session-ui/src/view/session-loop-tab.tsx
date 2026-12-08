import {
  DisclosureContent,
  DisclosureTrigger,
  IconButton,
  InlineNotice,
  OpenIcon,
  useReducedMotion,
} from '@omne-harness/ui-kit'
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { arrangeChildren, type ChildRow } from '../model/child-rows.ts'
import type { ChildrenView, ChildSessionsStore } from '../model/child-sessions.ts'
import { isRecord, textOf } from '../model/plain.ts'
import type { PickedStop, SessionLoopSource } from '../model/session-loop.ts'
import type { ListedSession } from '../model/session-list.ts'
import { OpenHistoryContext } from './open-history.ts'
import { usePublication } from './transcript-arrivals.tsx'

type Said = Readonly<{ entry: string; from: string }>
const NONE: ReadonlyMap<string, never> = new Map<string, never>()
const FIRST_REREAD = 1000
const LAST_REREAD = 15000

/** The entries that newly came to this session, and the latest of them that is a sentence from another session. */
function useArrivals(
  session: string,
): Readonly<{ arrivals: ReadonlySet<string>; said: Said | null }> {
  const { entries, loaded } = useContext(OpenHistoryContext)
  const { arrivals } = usePublication(
    session,
    entries.map(entry => entry.entryId),
    loaded,
  )
  return useMemo(() => {
    let said: Said | null = null
    for (const entry of entries) {
      const from = isRecord(entry.payload) ? textOf(entry.payload['sender']) : undefined
      if (from !== undefined && arrivals.has(entry.entryId)) said = { entry: entry.entryId, from }
    }
    return { arrivals, said }
  }, [entries, arrivals])
}

/** A drop of ink that goes along the trunk from the row of the one who spoke up to the loop; still where motion is reduced. */
function Drop({ from, onGone }: Readonly<{ from: HTMLElement; onGone: () => void }>) {
  const reduced = useReducedMotion()
  const node = useRef<HTMLSpanElement>(null)
  const start = `0 ${String(from.offsetTop + from.offsetHeight / 2)}px`
  useLayoutEffect(() => {
    const drop = node.current
    if (drop === null || reduced) return
    drop.getBoundingClientRect()
    drop.style.translate = '0 0'
  }, [reduced])
  return (
    <span
      ref={node}
      className="omne-session-children-drop"
      aria-hidden="true"
      data-still={reduced || undefined}
      style={{ translate: start }}
      onTransitionEnd={onGone}
    />
  )
}

function Child({
  row,
  source,
  tenant,
  onToggle,
  onRunning,
  enter,
  place,
}: Readonly<{
  row: ChildRow
  source: SessionLoopSource
  tenant: string
  onToggle: (session: string, open: boolean) => void
  onRunning: (session: string, running: boolean) => void
  enter: (session: string) => void
  place: (session: string, node: HTMLElement | null) => void
}>) {
  const region = useId()
  const { session } = row
  const running = useCallback((on: boolean) => onRunning(session, on), [onRunning, session])
  return (
    <li className="omne-session-child" data-session={session} ref={node => place(session, node)}>
      <div className="omne-session-child-row">
        <DisclosureTrigger
          open={row.open}
          controls={region}
          onToggle={() => onToggle(session, !row.open)}
          className="omne-session-child-trigger"
        >
          <span className="omne-session-child-title">{row.title}</span>
          {source.row({ tenant, session, onRunning: running })}
        </DisclosureTrigger>
        <IconButton label="进入这个会话" size="icon-compact" onClick={() => enter(session)}>
          <OpenIcon aria-hidden="true" />
        </IconButton>
      </div>
      <div id={region} className="omne-session-child-body">
        <DisclosureContent open={row.open}>
          {source.draw({ tenant, session, ended: true })}
        </DisclosureContent>
      </div>
    </li>
  )
}

/** The sessions this one sent out as Session lists them: read again when this session has new entries, or the map names one not listed. */
function useChildren(
  store: ChildSessionsStore,
  tenant: string,
  session: string,
  sent: ReadonlyMap<string, string>,
  arrivals: ReadonlySet<string>,
): ChildrenView {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, session, listener),
    [store, tenant, session],
  )
  const view = useSyncExternalStore(subscribe, () => store.read(tenant, session))
  const asked = useRef(new Set<string>())
  useEffect(() => {
    if (arrivals.size > 0) void store.refresh(tenant, session)
  }, [arrivals, store, tenant, session])
  useEffect(() => {
    if (view.kind !== 'listed') return
    const known = new Set(view.children.map(item => item.session))
    const fresh = [...sent.keys()].filter(child => !known.has(child) && !asked.current.has(child))
    if (fresh.length === 0) return
    for (const child of fresh) asked.current.add(child)
    void store.refresh(tenant, session)
  }, [view, sent, store, tenant, session])
  return view
}

/** No event here tells that an agent the run waits for got its session: read again, soon then sparser, and once when the wait moved on. */
function useRereads(store: ChildSessionsStore, tenant: string, session: string, awaiting: number) {
  const seen = useRef(awaiting)
  useEffect(() => {
    if (seen.current !== awaiting) {
      seen.current = awaiting
      void store.refresh(tenant, session)
    }
    if (awaiting === 0) return
    let wait = FIRST_REREAD
    let timer: ReturnType<typeof setTimeout>
    const again = (): void => {
      void store.refresh(tenant, session)
      wait = Math.min(wait * 2, LAST_REREAD)
      timer = setTimeout(again, wait)
    }
    timer = setTimeout(again, wait)
    return () => clearTimeout(timer)
  }, [awaiting, store, tenant, session])
}

/** The column under the map: one row to a session sent out, the ones a stop sent together under it, and the drop. */
function SentOut({
  sessions,
  sent,
  said,
  source,
  tenant,
  enter,
}: Readonly<{
  sessions: readonly ListedSession[]
  sent: ReadonlyMap<string, string>
  said: Said | null
  source: SessionLoopSource
  tenant: string
  enter: (session: string) => void
}>) {
  const [running, setRunning] = useState<ReadonlyMap<string, boolean>>(NONE)
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(NONE)
  const [drop, setDrop] = useState<Said | null>(null)
  const rows = useRef(new Map<string, HTMLElement>())
  useEffect(() => {
    if (said !== null) setDrop(said)
  }, [said])
  const onRunning = useCallback(
    (child: string, on: boolean) => setRunning(was => new Map(was).set(child, on)),
    [],
  )
  const onToggle = useCallback(
    (child: string, open: boolean) => setToggled(was => new Map(was).set(child, open)),
    [],
  )
  const place = useCallback((child: string, node: HTMLElement | null) => {
    if (node === null) rows.current.delete(child)
    else rows.current.set(child, node)
  }, [])
  const child = (row: ChildRow) => (
    <Child
      key={row.session}
      row={row}
      source={source}
      tenant={tenant}
      onToggle={onToggle}
      onRunning={onRunning}
      enter={enter}
      place={place}
    />
  )
  const from = drop === null ? undefined : rows.current.get(drop.from)
  return (
    <section className="omne-session-children" aria-label="派出去的 agent">
      <p className="omne-session-children-title">派出去的 agent</p>
      <ul className="omne-session-children-rows">
        {arrangeChildren({ children: sessions, sent, running, toggled }).map(group =>
          group.station === null ? (
            group.rows.map(child)
          ) : (
            <li key={`station:${group.station}`} className="omne-session-children-group">
              <p className="omne-session-children-station">
                {group.station} · 派出 {group.rows.length}
              </p>
              <ul className="omne-session-children-rows">{group.rows.map(child)}</ul>
            </li>
          ),
        )}
      </ul>
      {drop !== null && from !== undefined && (
        <Drop key={drop.entry} from={from} onGone={() => setDrop(null)} />
      )}
    </section>
  )
}

/** The loop of this session, then the sessions it sent out one to a row, and a drop when one of them speaks. */
export function SessionLoopTab({
  source,
  store,
  tenant,
  session,
  enter,
  ended = false,
  onSelect,
}: Readonly<{
  source: SessionLoopSource
  store: ChildSessionsStore
  tenant: string
  session: string
  enter: (session: string) => void
  ended?: boolean
  onSelect?: (picked: PickedStop | null) => void
}>) {
  const [sent, setSent] = useState<ReadonlyMap<string, string>>(NONE)
  const [awaiting, setAwaiting] = useState(0)
  const { arrivals, said } = useArrivals(session)
  const view = useChildren(store, tenant, session, sent, arrivals)
  useRereads(store, tenant, session, awaiting)
  return (
    <div className="omne-session-loop">
      {source.draw({
        tenant,
        session,
        ended,
        onDispatched: setSent,
        onAwaiting: setAwaiting,
        ...(onSelect === undefined ? {} : { onSelect }),
      })}
      {view.kind === 'unreadable' && (
        <InlineNotice tone="unknown" title="读不出这个会话派出去的 agent。" still />
      )}
      {view.kind === 'listed' && view.children.length > 0 && (
        <SentOut
          sessions={view.children}
          sent={sent}
          said={said}
          source={source}
          tenant={tenant}
          enter={enter}
        />
      )}
    </div>
  )
}
