import type { ComputerWindows } from '@omne-harness/computer-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import {
  calling,
  EmptyState,
  IconButton,
  NoticeLine,
  ReadBlock,
  ReadingIcon,
  shownOf,
  useReadAgain,
  ViewIcon,
  type Heard,
  type Looks,
  type NoticeFact,
} from '@omne-harness/ui-kit'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { ComputerClient } from '../model/client.ts'
import { agentOf, sent, windowsRead, WINDOWS } from '../model/windows.ts'
import { computerSession } from '../parts.ts'
import { LiveWindow } from './live-window.tsx'
import { WindowStrip } from './window-strip.tsx'

type Reach = Readonly<{ client: ComputerClient; tenant: TenantId; heard: Heard }>
const ALL: NoticeFact = {
  kind: 'unavailable',
  text: '你熔断了全部应用，agent 一样也碰不了。要解开，到屏幕顶上的菜单栏里按「全部解锁」。',
}

/** The windows of the machine a session and those it sent out are at, and the one being looked at as it is now. It goes
 *  where the agent goes until the person picks a window. */
export function SessionDesktop({
  session,
  looks,
  ...reach
}: Reach & Readonly<{ session: string; looks: Looks }>) {
  const { client, tenant, heard } = reach
  const [read, again] = useReadAgain(heard, async () =>
    windowsRead(await sent(() => client['list-windows']({ tenant, session }))),
  )
  return (
    <section className="computer-session" {...computerSession.props}>
      <ReadBlock read={read} onRetry={again}>
        {listed => (
          <Windows {...reach} listed={listed} session={session} looks={looks} onTurned={again} />
        )}
      </ReadBlock>
    </section>
  )
}

function Windows({
  client,
  tenant,
  listed: { locked, windows, unplaced },
  session,
  looks,
  onTurned,
}: Reach &
  Readonly<{ listed: ComputerWindows; session: string; looks: Looks; onTurned: () => void }>) {
  const picked = useSyncExternalStore(looks.subscribe, () => looks.of(session))
  const before = useRef<string | null>(null)
  const shown = shownOf(windows, picked, before.current, WINDOWS)
  useEffect(() => {
    before.current = shown?.window ?? null
  })
  const missing =
    unplaced === 0 ? null : (
      <p className="computer-window-of">另有 {unplaced} 扇窗说不清是哪个会话在用，没有列在这里。</p>
    )
  const all = locked ? <NoticeLine notice={ALL} /> : null
  if (shown === undefined)
    return (
      <>
        {all}
        <EmptyState icon={ReadingIcon} title="agent 还没有用这台机器上的应用" />
        {missing}
      </>
    )
  const call = calling(windows, shown.window, WINDOWS)
  const elsewhere = picked !== null && call !== undefined && call.window !== shown.window
  return (
    <>
      {all}
      <div className="computer-top">
        <WindowStrip
          windows={windows}
          session={session}
          shown={shown.window}
          onPick={window => looks.pick(session, window)}
        />
        {elsewhere ? (
          <IconButton
            label={call.hold.holder === 'person' ? '去等你帮忙的那扇窗' : '去 agent 正在用的那扇窗'}
            size="icon-compact"
            onClick={() => looks.pick(session, null)}
          >
            <ViewIcon aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
      {missing}
      <LiveWindow
        key={shown.window}
        client={client}
        tenant={tenant}
        view={shown}
        agent={agentOf(shown, session)}
        allLocked={locked}
        onTurned={(turn, answer) => {
          // They may have gone to another window while they waited for the answer.
          const stayed = looks.of(session) === picked
          const wide = turn === 'lock-app' || turn === 'unlock-app'
          if (answer.outcome === 'succeeded' && stayed && !wide)
            // Taken, the window is where the person is; given back, they go where the agent goes again.
            looks.pick(session, turn === 'done' || turn === 'cannot' ? null : shown.window)
          onTurned()
        }}
      />
    </>
  )
}
