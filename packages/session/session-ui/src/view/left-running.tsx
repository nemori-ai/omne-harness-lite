import { CloseIcon, IconButton, LoadingIndicator, StopIcon } from '@omne-harness/ui-kit'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { BackgroundCallItem, BackgroundCallsStore } from '../model/background-calls.ts'
import { placesIn, runningIn, without, type LeftPlace } from '../model/left-running.ts'
import type { PlaceChanges } from '../model/place-change.ts'
import type { AttachedHereView, WorkspaceSelectionView } from '../model/workspace-selection.ts'
import { callTitle, stateWord, useBackgroundCalls, useCallStop } from './background-pane.tsx'

type At = Readonly<{ tenant: string; session: string }>

function LeftCall({
  call,
  where,
  onStop,
}: {
  readonly call: BackgroundCallItem
  readonly where: string | null
  readonly onStop: (call: BackgroundCallItem) => Promise<string | null>
}) {
  const { stoppable, stopping, said, stop } = useCallStop(call, onStop)
  const { intent, preview } = call.label
  const title = intent === null && preview !== '' ? preview : callTitle(call.label)
  const command = preview === '' ? null : <code title={preview}>{preview}</code>
  return (
    <li>
      <span className="omne-left-call">
        {title === preview ? null : <span title={title}>{title}</span>}
        {command}
      </span>
      {where === null ? null : <span className="omne-left-where">{where}</span>}
      {stateWord(call)}
      {stoppable ? (
        <IconButton
          label={`停止 ${title}`}
          size="icon-compact"
          aria-busy={stopping || undefined}
          onClick={stop}
        >
          {stopping ? <LoadingIndicator size="sm" /> : <StopIcon aria-hidden="true" />}
        </IconButton>
      ) : null}
      {said === null ? null : <span role="status">{said}</span>}
    </li>
  )
}

function LeftCalls({
  store,
  places,
  tenant,
  session,
  onGone,
  back,
}: At &
  Readonly<{
    store: BackgroundCallsStore
    places: readonly [LeftPlace, ...LeftPlace[]]
    onGone: () => void
    back: () => void
  }>) {
  const view = useBackgroundCalls(store, tenant, session)
  const { inside, untold } = runningIn(view, places)
  const [isAsked, asked] = useState(false)
  useEffect(
    () => void store.refresh(tenant, session).then(() => asked(true)),
    [store, tenant, session],
  )
  const isStopping = useRef(false)
  const isOver = isAsked && view.kind === 'listed' && inside.length + untold.length === 0
  // What starts later in the same place was not left running by this change.
  useEffect(() => {
    if (!isOver) return
    if (isStopping.current && document.activeElement === document.body) back()
    onGone()
  })
  const isUnread = view.kind === 'unreadable'
  if (inside.length === 0 && untold.length === 0 && !isUnread) return null
  const running = new Set(inside.map(({ place }) => place))
  const named = running.size === 0 ? places : places.filter(place => running.has(place))
  const names = named.map(({ name }) => `「${name}」`).join('')
  const count = `，${named.length > 1 ? '它们' : '它'}里面还有 ${String(inside.length)} 项在跑。不停的照样跑完`
  const said = isUnread ? '。里面还有没有在跑的，现在读不到' : inside.length === 0 ? '' : count
  const close = (): void => {
    onGone()
    back()
  }
  const onStop = (call: BackgroundCallItem) => {
    isStopping.current = true
    return store.stop(tenant, session, call)
  }
  return (
    <div className="omne-attached-ask" role="group" aria-label="拿掉的里面还在跑的">
      <div className="omne-left-said">
        <p role="status">{`${names}已经不挂在这里${said}。`}</p>
        <IconButton label="关闭" size="icon-compact" onClick={close}>
          <CloseIcon aria-hidden="true" />
        </IconButton>
      </div>
      {inside.length === 0 ? null : (
        <ul className="omne-left-calls">
          {inside.map(({ call, place }) => (
            <LeftCall
              key={call.id}
              call={call}
              where={named.length > 1 ? place.name : null}
              onStop={onStop}
            />
          ))}
        </ul>
      )}
      {untold.length === 0 ? null : (
        <p>
          {`${inside.length === 0 ? '' : '另'}有 ${String(untold.length)} 项说不出开在哪个工作区：${untold.map(({ label }) => callTitle(label)).join('、')}。要停，到「后台」里停。`}
        </p>
      )}
    </div>
  )
}

/** What still runs in the workspaces the person just took away: each is stopped only if the person says so. */
export function LeftRunning({
  changes,
  store,
  now,
  here,
  tenant,
  session,
  back,
}: At &
  Readonly<{
    changes: PlaceChanges
    store: BackgroundCallsStore
    now: WorkspaceSelectionView
    here: AttachedHereView
    back: () => void
  }>) {
  const subscribe = useCallback(
    (listener: () => void) => changes.subscribeLeft({ tenant, session }, listener),
    [changes, tenant, session],
  )
  const left = useSyncExternalStore(subscribe, () => changes.left({ tenant, session }))
  const [first, ...others] = without(left, placesIn(now, here) ?? [])
  if (first === undefined) return null
  return (
    <LeftCalls
      key={[first, ...others].map(({ instance }) => instance).join()}
      store={store}
      places={[first, ...others]}
      tenant={tenant}
      session={session}
      onGone={() => changes.forgetLeft({ tenant, session })}
      back={back}
    />
  )
}
