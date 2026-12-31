import type { AttachedEntry, Reader } from '@omne-harness/shell-contract'
import type { ChildSessionsStore } from '../model/child-sessions.ts'
import type { CallRecordsStore } from '../model/call-records.ts'
import type { LoopKindsStore } from '../model/loop-kinds.ts'
import type { SessionLoopSource } from '../model/session-loop.ts'
import type { SessionResources } from '../model/session-resources.ts'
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
} from '@omne-harness/ui-kit'
import {
  useCallback,
  useContext,
  useId,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { GatheredCalls } from '../model/gathered-calls.ts'
import type { BackgroundCallItem, BackgroundCallsStore } from '../model/background-calls.ts'
import { SideFrameContext } from './side-frame.tsx'
import { SessionLoopTab } from './session-loop-tab.tsx'
import { useShownTabs, type SideStanding } from './side-standing.ts'
import { SidePanel, type SideEntry } from './side-panel.tsx'
import { sessionSideBackgroundCall } from '../parts.ts'

export const BACKGROUND_CALLS = 'background-calls'

export function useBackgroundCalls(store: BackgroundCallsStore, tenant: string, session: string) {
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
export function stateWord(call: BackgroundCallItem): ReactNode {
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

export const callTitle = ({ tool, command, intent }: BackgroundCallItem['label']): string =>
  intent ?? (command === null ? tool : `${tool} ${command}`)

const drawn = (detail: ReactNode): boolean =>
  Array.isArray(detail) ? detail.length > 0 : detail !== null && detail !== undefined

export function useCallStop(
  call: BackgroundCallItem,
  onStop: (call: BackgroundCallItem) => Promise<string | null>,
) {
  const [stopping, setStopping] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const stoppable = call.stop === null && call.status !== 'ended-pending'
  const stop = (): void => {
    if (stopping) return
    setStopping(true)
    void onStop(call).then(text => {
      setSaid(text)
      setStopping(false)
    })
  }
  return { stoppable, stopping, said, stop }
}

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
  const { stoppable, stopping, said, stop } = useCallStop(call, onStop)
  const region = useId()
  const { tool, command, preview } = call.label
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
          <span className="omne-background-call-intent">{callTitle(call.label)}</span>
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

const NOTHING_SHOWN: ReadonlySet<string> = new Set()
const NOT_GATHERED = { of: () => NOTHING_SHOWN, subscribe: () => () => undefined }

/** One line of receipt weight above the composer while calls run in the background; it opens 后台. */
export function BackgroundHint({
  store,
  gathered = NOT_GATHERED,
  tenant,
  session,
}: {
  readonly store: BackgroundCallsStore
  readonly gathered?: Pick<GatheredCalls, 'of' | 'subscribe'>
  readonly tenant: string
  readonly session: string
}) {
  const frame = useContext(SideFrameContext)
  const view = useBackgroundCalls(store, tenant, session)
  const shown = useSyncExternalStore(gathered.subscribe, () => gathered.of(session))
  if (view.kind !== 'listed') return null
  const count = view.calls.filter(({ producer }) => !shown.has(producer.call)).length
  if (count === 0) return null
  return (
    <Button
      variant="ghost"
      size="compact"
      className="omne-background-hint"
      aria-controls={frame?.sideId}
      // A click the keyboard made has no pointer count: then the bubble takes the focus, as from the figure.
      onClick={event => frame?.reveal(BACKGROUND_CALLS, event.detail === 0)}
    >
      后台有 {count} 项在跑
    </Button>
  )
}

const SESSION_LOOP = 'session-loop'
const NO_LOOP: Reader<SessionLoopSource> = {
  get: () => undefined,
  subscribe: () => () => undefined,
}

/** What the tab 环 is drawn from: the drawing another module offers, the sessions sent out, and the way into one. */
export type LoopTab = Readonly<{
  source: Reader<SessionLoopSource>
  children: ChildSessionsStore
  enter: (session: string) => void
  kinds: LoopKindsStore
  records: CallRecordsStore
}>

/** The side area of a session: the entries others placed, then 环 while a drawing is offered, then 后台 while calls run there. */
function useLoopTab(
  loop: LoopTab | undefined,
  tenant: string,
  session: string,
): readonly SideEntry[] {
  const offered = loop?.source ?? NO_LOOP
  const source = useSyncExternalStore(offered.subscribe, offered.get)
  const kinds = loop?.kinds
  const subscribe = useCallback(
    (listener: () => void) => kinds?.subscribe(tenant, session, listener) ?? (() => undefined),
    [kinds, tenant, session],
  )
  const kind = useSyncExternalStore(subscribe, () => kinds?.read(tenant, session) ?? 'other')
  if (source === undefined || loop === undefined || kind === 'graph') return []
  const node = (
    <SessionLoopTab
      key={`${tenant}\u0000${session}`}
      source={source}
      store={loop.children}
      tenant={tenant}
      session={session}
      enter={loop.enter}
    />
  )
  return [{ id: SESSION_LOOP, label: '环', node }]
}

export type PlaceTab = Readonly<{ id: string | undefined; resources: SessionResources }>

function usePlaceTab(place: PlaceTab | undefined, tenant: string, session: string) {
  const resources = place?.id === undefined ? undefined : place.resources
  const subscribe = useCallback(
    (listener: () => void) => resources?.subscribe(tenant, session, listener) ?? (() => undefined),
    [resources, tenant, session],
  )
  const kind = useSyncExternalStore(subscribe, () => resources?.read(tenant, session).kind)
  return { home: kind === 'attached' ? place?.id : undefined, undecided: kind === 'unread' }
}

const putFirst = (entries: readonly SideEntry[], id: string | undefined): readonly SideEntry[] =>
  entries.toSorted((a, b) => Number(b.id === id) - Number(a.id === id))

export function SideWithBackground({
  entries: given,
  matched = [],
  store,
  loop,
  place,
  standing,
  tenant,
  session,
  detail,
}: {
  readonly entries: readonly AttachedEntry[]
  readonly matched?: readonly AttachedEntry[]
  readonly store: BackgroundCallsStore
  readonly loop?: LoopTab
  readonly place?: PlaceTab
  readonly standing?: Reader<SideStanding> | undefined
  readonly tenant: string
  readonly session: string
  readonly detail: (call: string) => ReactNode
}) {
  const entries = useShownTabs(standing, tenant, session, given)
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
  const own = [...entries, ...useLoopTab(loop, tenant, session)]
  const all = count > 0 || shownFor === session ? [...own, entry] : own
  const { home, undecided } = usePlaceTab(place, tenant, session)
  return (
    <SidePanel
      entries={putFirst([...matched, ...all], place?.id)}
      home={home}
      preferred={matched[0]?.id}
      matched={matched.length > 0 && !undecided}
    />
  )
}
