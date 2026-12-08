import type { AttachedEntry } from '@omne-harness/shell-contract'
import {
  Button,
  CodeSurface,
  DisclosureContent,
  DisclosureTrigger,
  EmptyState,
  IconButton,
  InlineNotice,
  LoadingIndicator,
  LoadingState,
  StateWord,
  StopIcon,
  ProcessIcon,
  type StateLabel,
} from '@omne-harness/ui-kit'
import {
  useCallback,
  useContext,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type {
  BackgroundCallItem,
  BackgroundCallsStore,
  BackgroundCallsView,
} from '../model/background-calls.ts'
import { SideFrameContext } from './side-frame.tsx'
import { SidePanel, type SideEntry } from './side-panel.tsx'
import { sessionSideBackgroundCall } from '../parts.ts'

export const BACKGROUND_CALLS = 'background-calls'

function useBackgroundCalls(store: BackgroundCallsStore, tenant: string, session: string) {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, session, listener),
    [store, tenant, session],
  )
  return useSyncExternalStore(subscribe, () => store.read(tenant, session))
}

const STOPPING = (
  <span role="status" aria-label="正在停">
    <LoadingIndicator size="sm" />
  </span>
)

/** Running is what this list holds and says nothing; a stop under way says so until the call leaves the list. */
function stateWord(call: BackgroundCallItem): ReactNode {
  if (call.stop !== null && call.stop.progress !== 'proven') return STOPPING
  switch (call.status) {
    case 'running':
      return null
    case 'queued':
      return <StateWord state="queued" />
    case 'ended-pending':
      return <StateWord state="ended" />
    case 'stopping':
      return STOPPING
    case 'unknown':
      return <StateWord state="unknown" title="不知道它现在怎样了" />
  }
}

const STOPPED_BY: Readonly<Record<string, string>> = {
  agent: 'Agent 要停下它',
  system: '系统要停下它',
}

function stoppedBy(stop: NonNullable<BackgroundCallItem['stop']>): string | null {
  if (stop.initiator === 'user') return null
  const who = STOPPED_BY[stop.initiator] ?? '有人要停下它'
  return stop.reason === null ? who : `${who}：${stop.reason}`
}

const titleOf = ({ tool, command, intent }: BackgroundCallItem['label']): string =>
  intent ?? (command === null ? tool : `${tool} ${command}`)

const drawn = (detail: ReactNode): boolean =>
  Array.isArray(detail) ? detail.length > 0 : detail !== null && detail !== undefined

/** One call: a process row that unfolds in place; 停止 is the one action at its end. */
function CallRow({
  call,
  onStop,
  detail,
}: {
  readonly call: BackgroundCallItem
  readonly onStop: (call: BackgroundCallItem) => Promise<string | null>
  readonly detail: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const region = useId()
  const { tool, command, preview } = call.label
  const stoppable = call.stop === null && call.status !== 'ended-pending'
  const stop = (): void => {
    if (stopping) return
    setStopping(true)
    void onStop(call).then(text => {
      setSaid(text)
      setStopping(false)
    })
  }
  return (
    <li
      className="omne-background-call"
      {...sessionSideBackgroundCall.props}
      data-call={call.id}
      data-status={call.status}
    >
      <div className="omne-background-call-row">
        <DisclosureTrigger
          open={open}
          controls={region}
          onToggle={() => setOpen(was => !was)}
          className="omne-background-call-trigger"
        >
          <span className="omne-background-call-intent">{titleOf(call.label)}</span>
          {stateWord(call)}
        </DisclosureTrigger>
        {stoppable ? (
          <IconButton
            label="停止"
            size="icon-compact"
            aria-busy={stopping || undefined}
            onClick={stop}
          >
            {stopping ? <LoadingIndicator size="sm" /> : <StopIcon aria-hidden="true" />}
          </IconButton>
        ) : null}
      </div>
      {said === null ? null : (
        <p className="omne-background-call-said" role="status">
          {said}
        </p>
      )}
      <div id={region}>
        <DisclosureContent open={open}>
          <div className="omne-background-call-detail">
            {call.label.intent === null ? null : (
              <p className="omne-background-call-action">
                {preview !== '' || command === null ? tool : `${tool} ${command}`}
              </p>
            )}
            {preview === '' ? null : <CodeSurface name={command ?? '预览'} text={preview} />}
            {call.stop === null || stoppedBy(call.stop) === null ? null : (
              <p className="omne-background-call-last">{stoppedBy(call.stop)}</p>
            )}
            {call.lastLine === null || drawn(detail) ? null : (
              <p className="omne-background-call-last">{call.lastLine}</p>
            )}
            {detail}
          </div>
        </DisclosureContent>
      </div>
    </li>
  )
}

const NEUTRAL = new Set(['denied', 'unknown'])

export function BackgroundPane({
  store,
  tenant,
  session,
  detail,
}: {
  readonly store: BackgroundCallsStore
  readonly tenant: string
  readonly session: string
  readonly detail: (call: string) => ReactNode
}) {
  const view = useBackgroundCalls(store, tenant, session)
  const onStop = (call: BackgroundCallItem) => store.stop(tenant, session, call)
  if (view.kind === 'unread') return <LoadingState label="正在读后台调用…" />
  if (view.kind === 'unreadable')
    return (
      <InlineNotice tone={NEUTRAL.has(view.reason) ? 'neutral' : 'caution'} detail={view.reason}>
        后台调用现在读不到。
      </InlineNotice>
    )
  return (
    <section className="omne-background-pane" aria-label="本会话的后台调用">
      {view.calls.length === 0 ? (
        <EmptyState icon={ProcessIcon} title="没有在后台的调用。" />
      ) : (
        <ul className="omne-background-calls">
          {view.calls.map(call => (
            <CallRow
              key={call.id}
              call={call}
              onStop={onStop}
              detail={detail(call.producer.call)}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

/** One line of receipt weight above the composer while calls run in the background; it opens 后台. */
export function BackgroundHint({
  store,
  tenant,
  session,
}: {
  readonly store: BackgroundCallsStore
  readonly tenant: string
  readonly session: string
}) {
  const frame = useContext(SideFrameContext)
  const view = useBackgroundCalls(store, tenant, session)
  if (view.kind !== 'listed' || view.calls.length === 0) return null
  return (
    <Button
      variant="ghost"
      size="compact"
      className="omne-background-hint"
      aria-controls={frame?.sideId}
      // A click the keyboard made has no pointer count: then the bubble takes the focus, as from the figure.
      onClick={event => frame?.reveal(BACKGROUND_CALLS, event.detail === 0)}
    >
      后台有 {view.calls.length} 项在跑
    </Button>
  )
}

/** The side area of a session: the entries others placed, then 后台 while calls run there. */
export function SideWithBackground({
  entries,
  store,
  tenant,
  session,
  detail,
}: {
  readonly entries: readonly AttachedEntry[]
  readonly store: BackgroundCallsStore
  readonly tenant: string
  readonly session: string
  readonly detail: (call: string) => ReactNode
}) {
  const view = useBackgroundCalls(store, tenant, session)
  const count = view.kind === 'listed' ? view.calls.length : 0
  const [shownFor, setShownFor] = useState<string | null>(null)
  if (count > 0 && shownFor !== session) setShownFor(session)
  const pane = <BackgroundPane store={store} tenant={tenant} session={session} detail={detail} />
  const entry: SideEntry = {
    id: BACKGROUND_CALLS,
    label: '后台',
    ...(count > 0 ? { count } : {}),
    node: pane,
  }
  const all = count > 0 || shownFor === session ? [...entries, entry] : entries
  return <SidePanel entries={all} />
}

type Handed = Readonly<{ id: string; title: string; status: BackgroundCallItem['status'] | 'gone' }>

function useHanded(view: BackgroundCallsView, own: string | null): readonly Handed[] {
  const seen = useRef(new Map<string, Handed>())
  const ownSeen = useRef(own)
  if (ownSeen.current !== own) {
    ownSeen.current = own
    seen.current = new Map()
  }
  if (view.kind !== 'listed') return [...seen.current.values()]
  const now = view.calls.filter(call => call.producer.call !== own)
  const listed = new Set(now.map(call => call.id))
  for (const [id, was] of seen.current)
    if (!listed.has(id)) seen.current.set(id, { ...was, status: 'gone' })
  for (const call of now)
    seen.current.set(call.id, { id: call.id, title: titleOf(call.label), status: call.status })
  return [...seen.current.values()]
}

const HANDED_WORD: Readonly<Record<Handed['status'], StateLabel>> = {
  queued: 'queued',
  running: 'working',
  'ended-pending': 'ended',
  stopping: 'working',
  unknown: 'unknown',
  gone: 'ended',
}

/** What the call handed to the background: a line on the bar, a row each on the stage; each opens the side's 后台. */
export function HandedWork({
  store,
  tenant,
  session,
  own,
  at,
}: {
  readonly store: BackgroundCallsStore
  readonly tenant: string
  readonly session: string
  readonly own: string | null
  readonly at: 'bar' | 'stage'
}) {
  const frame = useContext(SideFrameContext)
  const handed = useHanded(useBackgroundCalls(store, tenant, session), own)
  const open = (keyboard: boolean): void => frame?.reveal(BACKGROUND_CALLS, keyboard)
  if (at === 'bar') {
    const going = handed.filter(item => item.status !== 'gone')
    const [first] = going
    if (first === undefined) return null
    return (
      <Button
        variant="ghost"
        size="compact"
        className="omne-call-handed"
        aria-controls={frame?.sideId}
        onClick={event => open(event.detail === 0)}
      >
        <ProcessIcon aria-hidden="true" />
        <span className="omne-call-handed-title">
          {first.title}
          {going.length > 1 ? ` 等 ${String(going.length)} 件` : ''}
        </span>
      </Button>
    )
  }
  if (handed.length === 0) return null
  return (
    <>
      <h3 className="omne-call-rail-head">交出的事</h3>
      <ul className="omne-call-rail-list">
        {handed.map(item => (
          <li key={item.id} data-status={item.status}>
            <Button
              variant="ghost"
              size="compact"
              className="omne-call-rail-item"
              aria-controls={frame?.sideId}
              onClick={event => open(event.detail === 0)}
            >
              <span className="omne-call-rail-title">{item.title}</span>
              <StateWord state={HANDED_WORD[item.status]} />
            </Button>
          </li>
        ))}
      </ul>
    </>
  )
}
