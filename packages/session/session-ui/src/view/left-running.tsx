import { CloseIcon, IconButton, LoadingIndicator, StopIcon } from '@omne-harness/ui-kit'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { BackgroundCallItem, BackgroundCallsStore } from '../model/background-calls.ts'
import { placesIn, runningIn, without, type LeftPlace } from '../model/left-running.ts'
import type { PlaceChanges } from '../model/place-change.ts'
import type { WorkspaceSelectionView } from '../model/workspace-selection.ts'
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
  const title = callTitle(call.label)
  return (
    <li>
      <span className="omne-left-call">{where === null ? title : `${title} · ${where}`}</span>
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
  onDismiss,
}: At &
  Readonly<{
    store: BackgroundCallsStore
    places: readonly [LeftPlace, ...LeftPlace[]]
    onDismiss: () => void
  }>) {
  const view = useBackgroundCalls(store, tenant, session)
  const { inside, untold } = runningIn(view, places)
  useEffect(() => void store.refresh(tenant, session), [store, tenant, session])
  const isUnread = view.kind === 'unreadable'
  if (inside.length === 0 && untold.length === 0 && !isUnread) return null
  const names = places.map(({ name }) => `「${name}」`).join('')
  const count = `，它里面还有 ${String(inside.length)} 项在跑。不停的照样跑完`
  const said = isUnread ? '。里面还有没有在跑的，现在读不到' : inside.length === 0 ? '' : count
  const onStop = (call: BackgroundCallItem) => store.stop(tenant, session, call)
  return (
    <div className="omne-attached-ask" role="group" aria-label="拿掉的里面还在跑的">
      <div className="omne-left-said">
        <p role="status">{`${names}已经不挂在这里${said}。`}</p>
        <IconButton label="关闭" size="icon-compact" onClick={onDismiss}>
          <CloseIcon aria-hidden="true" />
        </IconButton>
      </div>
      {inside.length === 0 ? null : (
        <ul className="omne-left-calls">
          {inside.map(({ call, place }) => (
            <LeftCall
              key={call.id}
              call={call}
              where={places.length > 1 ? place.name : null}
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
  tenant,
  session,
}: At &
  Readonly<{ changes: PlaceChanges; store: BackgroundCallsStore; now: WorkspaceSelectionView }>) {
  const subscribe = useCallback(
    (listener: () => void) => changes.subscribeLeft({ tenant, session }, listener),
    [changes, tenant, session],
  )
  const left = useSyncExternalStore(subscribe, () => changes.left({ tenant, session }))
  const [first, ...others] = without(left, placesIn(now) ?? [])
  if (first === undefined) return null
  return (
    <LeftCalls
      key={[first, ...others].map(({ instance }) => instance).join()}
      store={store}
      places={[first, ...others]}
      tenant={tenant}
      session={session}
      onDismiss={() => changes.forgetLeft({ tenant, session })}
    />
  )
}
