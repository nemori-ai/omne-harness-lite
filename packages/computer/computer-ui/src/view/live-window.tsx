import type { ComputerWindowView } from '@omne-harness/computer-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import { FOR_PERSON } from '@omne-harness/shell-contract'
import {
  AgentMark,
  drawnOn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  HoldRow,
  IconButton,
  LIVE_SHARE,
  LiveKeys,
  LiveStage,
  MoreIcon,
  NoticeLine,
  operates,
  useLivePointer,
  useLiveRoom,
  useNudge,
  type HoldTurn,
  type HoldWords,
  type LiveHands,
  type LiveRoom,
  type NoticeFact,
  type StageWords,
  type WiderLock,
} from '@omne-harness/ui-kit'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ComputerClient } from '../model/client.ts'
import { inPicture, windowShare, type PastWindow } from '../model/past-window.ts'
import { WatchedWindow, type AgentStep } from '../model/watched-window.ts'
import { nameOf, sent, turnNotice, type Answer } from '../model/windows.ts'
import { computerHold, computerStage } from '../parts.ts'

const LOCK = '锁住之后 agent 碰不了这扇窗，也不会自动交回，只有你能解开'
const WORDS: HoldWords = {
  busy: 'agent 正在用这扇窗，你在旁观',
  idle: '你在旁观，agent 随时可以用这扇窗',
  asked: 'agent 请你帮忙，按「接管」就能在画面里动手',
  mine: '你已接管，直接在画面里点、滚、打字，做完按「交还」',
  lockedAgent: '锁着，agent 碰不了这扇窗',
  lockedMine: '锁着，agent 碰不了，也不会自动交回',
  take: 'agent 立刻停手，这扇窗归你操作',
  lock: LOCK,
  halt: `马上停住 agent。${LOCK}`,
}
const STAGE: StageWords = {
  reading: '正在打开画面',
  away: '画面断了，正在重新连上',
  closed: '这扇窗已经关了',
  refused: '你现在看不了这扇窗',
}

/** The lock a window is under without being locked itself: of its application, or of every application there is. */
function widerLock(all: boolean, { app }: ComputerWindowView): WiderLock | undefined {
  if (all) return { says: '全部应用都熔断着，agent 碰不了这扇窗', unlocks: false }
  if (!app.locked) return undefined
  return { says: `你熔断了「${app.name}」，它的窗口 agent 一扇也碰不了`, unlocks: true }
}

export type WindowTurn = HoldTurn | 'lock-app' | 'unlock-app'
function turnOver(
  client: ComputerClient,
  turn: WindowTurn,
  tenant: TenantId,
  { window, app }: ComputerWindowView,
): Promise<Answer> {
  return sent(() => {
    switch (turn) {
      case 'take':
        return client['take-window']({ tenant, window })
      case 'lock':
        return client['lock-window']({ tenant, window })
      case 'unlock':
        return client['unlock-window']({ tenant, window })
      case 'lock-app':
        return client['lock-app']({ tenant, app: app.run })
      case 'unlock-app':
        return client['unlock-app']({ tenant, app: app.run })
      default:
        return client['return-window']({ tenant, window, did: turn })
    }
  })
}

/** The system may ask the person before the first picture, over whatever they are at: so it comes only once they look here. */
let shownBefore = false
function useLooking(): boolean {
  const [looking, setLooking] = useState(() => shownBefore || document.hasFocus())
  useEffect(() => {
    if (looking) return undefined
    const come = () => setLooking(true)
    window.addEventListener('focus', come)
    return () => window.removeEventListener('focus', come)
  }, [looking])
  return looking
}

const DOES: Readonly<Record<string, string>> = {
  fill: '填写',
  set: '设值',
  select: '选中',
  pick: '选一项',
  click: '点按',
  scroll: '滚动',
  hover: '指着',
  drag: '拖动',
  window: '摆放',
}
/** A title may be a whole sentence; what is written at a point of the picture may not. */
const NAME_ROOM = 12
const shortly = (name: string): string => {
  const all = Array.from(name)
  return all.length > NAME_ROOM ? `${all.slice(0, NAME_ROOM).join('')}…` : name
}
const CAME = { going: '', done: '', sent: '，没看到效果', unknown: '，不知道成没成' } as const
/** Where the agent is at work, in this picture alone: no pointer of the person's screen moves for it. */
function StepMark({
  step,
  at,
  end,
  past,
  agent,
}: AgentStep & Readonly<{ past: PastWindow | null; agent: string | null }>) {
  const { x, y } = inPicture(at, past)
  return (
    <AgentMark left={x / LIVE_SHARE} top={y / LIVE_SHARE} data-end={end}>
      {`${agent === null ? 'agent' : shortly(agent)} ${DOES[step] ?? '操作'}${CAME[end]}`}
    </AgentMark>
  )
}

/** What is said over the picture, where it is not the window as it is now. */
function veilOf(
  looking: boolean,
  { link, dark, onScreen }: Readonly<{ link: string; dark: boolean; onScreen: boolean }>,
): string | null {
  if (!looking) return '点一下 omne 的窗口，就看得到 agent 正在用的这扇窗'
  if (link !== 'live') return null
  if (dark)
    return '系统还没许 omne 录屏，所以没有画面；到「系统设置 › 隐私与安全性 › 录屏与系统录音」里打开，才能在这里操作。锁照样管用'
  return onScreen ? null : '这扇窗收起来了，看到的是收起之前的样子'
}

function WholeApp({
  name,
  disabled,
  onLock,
}: Readonly<{ name: string; disabled: boolean; onLock: () => void }>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="整个应用" size="icon-compact" disabled={disabled}>
          <MoreIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onLock}>{`熔断「${name}」的全部窗口`}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** One window as it is now, and everything the person does with it: in the picture, never with the pointer of their screen. */
export function LiveWindow({
  client,
  tenant,
  view,
  agent,
  allLocked,
  onTurned,
}: Readonly<{
  client: ComputerClient
  tenant: TenantId
  view: ComputerWindowView
  /** What the agent at this window goes by, where it is not the one of the session looked at. */
  agent: string | null
  allLocked: boolean
  onTurned: (turn: WindowTurn, answer: Answer) => void
}>) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const keys = useRef<HTMLTextAreaElement>(null)
  const [pressed, setPressed] = useState({ x: 0, y: 0 })
  const [told, setTold] = useState<NoticeFact | null>(null)
  const [waiting, setWaiting] = useState<WindowTurn | null>(null)
  const { button, nudge } = useNudge()
  const looking = useLooking()
  const [watched] = useState(
    () => new WatchedWindow({ client, tenant, window: view.window, draw: drawnOn(canvas) }),
  )
  useEffect(() => () => watched.leave(), [watched])
  const state = useSyncExternalStore(watched.subscribe, watched.getState)
  const room = useRef<LiveRoom>(undefined)
  const look = () => {
    if (room.current === undefined) watched.leave()
    else if (looking) watched.look(room.current)
  }
  useLiveRoom(stage, seen => {
    room.current = seen
    look()
  })
  useEffect(look, [looking])
  if (state.size !== null) shownBefore = true
  const hold = state.hold ?? view.hold
  const { link } = state
  const wider = widerLock(allLocked, view)
  const turn = async (which: WindowTurn) => {
    setWaiting(which)
    setTold(null)
    const answer = await turnOver(client, which, tenant, view)
    setWaiting(null)
    setTold(turnNotice(answer))
    onTurned(which, answer)
  }
  const mine = operates(state.hold) && link === 'live' && !state.dark && wider === undefined
  const hands: LiveHands = {
    mine,
    scale: box => (box.width * windowShare(state.past)) / LIVE_SHARE,
    onDo(input) {
      if (input.act === 'down') {
        setPressed(input.at)
        setTold(null)
      }
      watched.do(input)
    },
    onBarred: nudge,
  }
  const pointer = useLivePointer(canvas, keys, hands)
  useEffect(() => {
    if (mine) keys.current?.focus({ preventScroll: true })
  }, [mine])
  const over = link === 'closed' || link === 'refused'
  const name = nameOf({ title: state.title ?? view.title, app: view.app })
  const said = told ?? state.notice
  const veil = over ? null : veilOf(looking, state)
  return (
    <>
      {over ? null : (
        <HoldRow
          hold={hold}
          busy={view.busy}
          words={WORDS}
          wider={wider}
          waiting={waiting === 'lock-app' ? 'lock' : waiting === 'unlock-app' ? 'unlock' : waiting}
          way={button}
          onTurn={which =>
            void turn(which === 'unlock' && wider !== undefined ? 'unlock-app' : which)
          }
          {...computerHold.props}
        >
          {wider !== undefined ? null : (
            <WholeApp
              name={view.app.name}
              disabled={waiting !== null}
              onLock={() => void turn('lock-app')}
            />
          )}
        </HoldRow>
      )}
      <LiveStage
        stage={stage}
        canvas={canvas}
        fits
        size={state.size}
        tone={hold.locked || wider !== undefined ? 'locked' : mine ? 'mine' : 'watching'}
        link={looking ? link : 'live'}
        label={`窗口的画面：${name}`}
        words={STAGE}
        picture={{ ...FOR_PERSON, hidden: state.dark, ...pointer }}
        over={
          <>
            {/* Where the person pressed last, so an input method opens beside it. */}
            <LiveKeys
              keys={keys}
              hands={hands}
              label="往窗口里打字"
              style={{
                left: `${String((pressed.x / LIVE_SHARE) * 100)}%`,
                top: `${String((pressed.y / LIVE_SHARE) * 100)}%`,
              }}
            />
            {state.agent === null ? null : (
              <StepMark {...state.agent} past={state.past} agent={agent} />
            )}
          </>
        }
        {...computerStage.props}
      >
        {veil === null ? null : (
          <p className="omne-live-veil" role="status">
            {veil}
          </p>
        )}
      </LiveStage>
      {said === null ? null : <NoticeLine notice={said} />}
    </>
  )
}
