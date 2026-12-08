import { PART_ATTRIBUTE, type Reader } from '@omne-harness/shell-contract'
import { ConversationIcon, ExpandIcon, FigureSeat, IconButton } from '@omne-harness/ui-kit'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import {
  readCallFocus,
  writeCallFocus,
  type CallPlace,
  type CallStanding,
  type SessionCallFace,
} from '../model/call-face.ts'
import type { CallSaid } from '../model/live-call.ts'
import { sessionCallBar, sessionCallStage, sessionComposerInput } from '../parts.ts'

const NOBODY: Reader<SessionCallFace> = { get: () => undefined, subscribe: () => () => {} }
const NOTHING = () => () => {}

export function useCallFace(
  reader: Reader<SessionCallFace> | undefined,
): SessionCallFace | undefined {
  const held = reader ?? NOBODY
  return useSyncExternalStore(held.subscribe, held.get)
}

function useStanding(face: SessionCallFace | undefined, place: CallPlace | null): CallStanding {
  const tenant = place?.tenant
  const session = place?.session
  const subscribe = useCallback(
    (listener: () => void) =>
      face === undefined || tenant === undefined || session === undefined
        ? NOTHING()
        : face.subscribe({ tenant, session }, listener),
    [face, tenant, session],
  )
  return useSyncExternalStore(subscribe, () =>
    face === undefined || tenant === undefined || session === undefined
      ? 'none'
      : face.standing({ tenant, session }),
  )
}

const deviceStore = (): Storage => window.localStorage

/** Whether the column is the call's stage now: only in a call, and as this device last chose. */
function useStaged(standing: CallStanding, store: () => Storage) {
  const [chosen, setChosen] = useState(() => readCallFocus(store))
  const choose = useCallback(
    (staged: boolean) => {
      setChosen(staged)
      writeCallFocus(store, staged)
    },
    [store],
  )
  return { staged: standing === 'call' && chosen, choose }
}

/** Where the keyboard goes as the column changes: onto the stage's way back, and back into the composer. */
function useFocusFollows(staged: boolean, root: HTMLElement | null): void {
  const was = useRef(staged)
  useEffect(() => {
    if (was.current === staged) return
    was.current = staged
    const target = staged
      ? root?.querySelector<HTMLElement>('[data-call-back]')
      : root?.querySelector<HTMLElement>(`[${PART_ATTRIBUTE}="${sessionComposerInput.name}"]`)
    target?.focus()
  }, [staged, root])
}

export type NativeCallProps = Readonly<{
  face: SessionCallFace | undefined
  place: CallPlace | null
  open: string | null
  said: readonly CallSaid[]
  waiting: number
  handed: (own: string | null, at: 'bar' | 'stage') => ReactNode
  decisions: ReactNode
  store?: () => Storage
  children: (parts: Readonly<{ bar: ReactNode; entry: ReactNode }>) => ReactNode
}>

/** The call's places on a session's page: the entry in the composer's row, the bar above it, the 专注 stage. */
export function NativeCall({
  face,
  place,
  open,
  said,
  waiting,
  handed,
  decisions,
  store = deviceStore,
  children,
}: NativeCallProps) {
  const standing = useStanding(face, place)
  const { staged, choose } = useStaged(standing, store)
  const [root, setRoot] = useState<HTMLElement | null>(null)
  useFocusFollows(staged, root)
  const findRoot = useCallback((node: HTMLElement | null) => {
    setRoot(node?.closest<HTMLElement>('.omne-session-main') ?? null)
  }, [])
  if (face === undefined || place === null)
    return <div className="omne-call-flow">{children({ bar: null, entry: null })}</div>
  const bar = (
    <CallBar
      face={face}
      place={place}
      standing={standing}
      waiting={waiting}
      handed={handed(open, 'bar')}
      onStage={() => choose(true)}
    />
  )
  return (
    <>
      <div className="omne-call-flow" hidden={staged} ref={findRoot}>
        {children({ bar, entry: <face.Entry {...place} /> })}
      </div>
      {staged ? (
        <CallStage
          face={face}
          place={place}
          said={said}
          waiting={waiting}
          handed={handed(open, 'stage')}
          decisions={decisions}
          onBack={() => choose(false)}
        />
      ) : null}
    </>
  )
}

/** How many cards wait for the person: amber, the one colour of waiting; read out as it changes. */
function Waiting({ count }: { readonly count: number }) {
  return (
    <span className="omne-call-waiting" role="status">
      {count > 0 ? `${String(count)} 件事等你决定` : ''}
    </span>
  )
}

function CallBar({
  face,
  place,
  standing,
  waiting,
  handed,
  onStage,
}: {
  readonly face: SessionCallFace
  readonly place: CallPlace
  readonly standing: CallStanding
  readonly waiting: number
  readonly handed: ReactNode
  readonly onStage: () => void
}) {
  if (standing === 'none') return null
  if (standing === 'notice')
    return (
      <div className="omne-call-said" {...sessionCallBar.props}>
        <face.Status {...place} at="bar" />
      </div>
    )
  return (
    <section className="omne-call-bar" aria-label="通话" {...sessionCallBar.props}>
      <face.Status {...place} at="bar" />
      <span className="omne-call-bar-middle">
        {handed}
        <Waiting count={waiting} />
      </span>
      <face.Sources {...place} at="bar" />
      <span className="omne-call-bar-actions">
        <face.Waits {...place} at="bar" />
        {standing === 'call' ? (
          <IconButton label="专注" data-call-focus="" onClick={onStage}>
            <ExpandIcon aria-hidden="true" />
          </IconButton>
        ) : null}
        <face.Mute {...place} at="bar" />
        <face.HangUp {...place} at="bar" />
      </span>
    </section>
  )
}

/** The sentence said last, large: the agent's as its own voice, the person's under a small 你. */
function Words({ said }: { readonly said: readonly CallSaid[] }) {
  const now = said.at(-1)
  const before = said.length > 1 ? said.at(-2) : undefined
  return (
    <div className="omne-call-stage-words" aria-live="polite">
      {now === undefined ? null : (
        <p className="omne-call-stage-now" data-who={now.who}>
          {now.who === 'user' ? <span className="omne-call-stage-who">你</span> : null}
          {now.text}
        </p>
      )}
      {before === undefined ? null : (
        <p className="omne-call-stage-before">
          <span className="omne-call-stage-who">{before.who === 'user' ? '你' : 'Agent'}</span>
          {before.text}
        </p>
      )}
    </div>
  )
}

function CallStage({
  face,
  place,
  said,
  waiting,
  handed,
  decisions,
  onBack,
}: {
  readonly face: SessionCallFace
  readonly place: CallPlace
  readonly said: readonly CallSaid[]
  readonly waiting: number
  readonly handed: ReactNode
  readonly decisions: ReactNode
  readonly onBack: () => void
}) {
  return (
    <section className="omne-call-stage" aria-label="通话舞台" {...sessionCallStage.props}>
      <div className="omne-call-stage-centre">
        <div className="omne-call-stage-scene">
          <FigureSeat name="call-stage" priority={3} className="omne-call-stage-seat" />
          <face.Status {...place} at="stage" />
          <Words said={said} />
        </div>
        <face.Sources {...place} at="stage" />
        <div className="omne-call-stage-dock">
          <face.Mute {...place} at="stage" />
          <IconButton label="回到对话" data-call-back="" onClick={onBack}>
            <ConversationIcon aria-hidden="true" />
          </IconButton>
          <face.HangUp {...place} at="stage" />
        </div>
      </div>
      <aside className="omne-call-stage-rail" aria-label="这通电话里的事">
        <div className="omne-call-stage-handed">{handed}</div>
        <div className="omne-call-stage-cards">
          <Waiting count={waiting} />
          {decisions}
        </div>
      </aside>
    </section>
  )
}
