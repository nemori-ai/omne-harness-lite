import type { BrowserTabView } from '@omne-harness/browser-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import {
  drawnOn,
  HoldRow,
  InlineNotice,
  NoticeLine,
  operates,
  useNudge,
  type HoldTurn,
  type HoldWords,
} from '@omne-harness/ui-kit'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { sent, turnNotice, type Answer, type Told } from '../model/answers.ts'
import type { BrowserClient } from '../model/client.ts'
import { factOf } from '../model/tab-sight.ts'
import { goesOn, WatchedTab, type Screen } from '../model/watched-tab.ts'
import { browserHoldBar } from '../parts.ts'
import { PageBar } from './page-bar.tsx'
import { PageStage } from './page-stage.tsx'

const LOCK = '锁住之后谁都动不了这一页，也不会自动交回，只有你能解开'
const WORDS: HoldWords = {
  busy: 'agent 正在操作，你在旁观',
  idle: '你在旁观，agent 随时可以用这一页',
  asked: 'agent 请你帮忙，按「接管」就能动手',
  mine: '你已接管，agent 停手了',
  lockedAgent: '锁着，agent 碰不了这一页',
  lockedMine: '锁着，谁都动不了，也不会自动交回',
  take: 'agent 立刻停手，这一页归你操作',
  lock: LOCK,
  halt: `马上停住 agent。${LOCK}`,
}
const NOT_COPIED: Told = { kind: 'refused', text: '没能放进你的剪贴板。' }
const NOT_PASTED: Told = { kind: 'refused', text: '读不到你的剪贴板，按 ⌘V 粘贴。' }

export function ToldLine({ told }: Readonly<{ told: Told }>) {
  if (told.kind !== 'said') return <NoticeLine notice={told} />
  return (
    <InlineNotice tone="neutral" role="status">
      <p>{told.text}</p>
    </InlineNotice>
  )
}

function turnOver(client: BrowserClient, turn: HoldTurn, at: { tenant: TenantId; tab: string }) {
  return sent<Answer>(() => {
    switch (turn) {
      case 'take':
        return client['take-tab'](at)
      case 'lock':
        return client['lock-tab'](at)
      case 'unlock':
        return client['unlock-tab'](at)
      default:
        return client['return-tab']({ ...at, did: turn })
    }
  })
}

/** One tab as it is now, and everything the person does with it. */
export function LiveTab({
  client,
  tenant,
  view,
  onTurned,
  onOpen,
}: Readonly<{
  client: BrowserClient
  tenant: TenantId
  view: BrowserTabView
  onTurned: (turn: HoldTurn, answer: Answer) => void
  onOpen: (url: string) => void
}>) {
  const { tab } = view
  const canvas = useRef<HTMLCanvasElement>(null)
  const keys = useRef<HTMLTextAreaElement>(null)
  const [told, setTold] = useState<Told | null>(null)
  const [waiting, setWaiting] = useState<HoldTurn | null>(null)
  const { button, nudge } = useNudge()
  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).catch(() => setTold(NOT_COPIED))
  }
  const [watched] = useState(() => {
    const screen: Screen = {
      draw: drawnOn(canvas),
      copied: copy,
    }
    return new WatchedTab({ client, tenant, tab, screen })
  })
  useEffect(() => () => watched.leave(), [watched])
  const state = useSyncExternalStore(watched.subscribe, watched.getState)
  const hold = state.hold ?? factOf(view.hold)
  const mine = operates(state.hold) && state.link === 'live'
  useEffect(() => {
    if (mine) keys.current?.focus({ preventScroll: true })
  }, [mine])
  const over = state.link === 'closed' || state.link === 'refused'
  const turn = async (which: HoldTurn) => {
    setWaiting(which)
    setTold(null)
    const answer = await turnOver(client, which, { tenant, tab })
    setWaiting(null)
    setTold(turnNotice(answer))
    onTurned(which, answer)
  }
  const back = () => keys.current?.focus({ preventScroll: true })
  const paste = () => {
    void navigator.clipboard
      .readText()
      .then(text => (text === '' ? undefined : watched.do({ act: 'paste', text })))
      .catch(() => setTold(NOT_PASTED))
  }
  const said = told ?? state.notice
  return (
    <>
      <PageBar face={state.face} mine={mine} onDo={input => watched.do(input)} onLeave={back} />
      {over ? null : (
        <HoldRow
          hold={hold}
          busy={view.busy}
          words={WORDS}
          waiting={waiting}
          way={button}
          {...browserHoldBar.props}
          onTurn={which => void turn(which)}
        />
      )}
      <PageStage
        state={state}
        canvas={canvas}
        keys={keys}
        busy={view.busy}
        onRoom={room => (room === undefined ? watched.leave() : watched.look(room))}
        onBarred={nudge}
        replies={{
          answer(answer) {
            void watched.answer(answer)
            back()
          },
          hand: files => void watched.hand(files),
          act: input => {
            if (goesOn(input)) setTold(null)
            watched.do(input)
          },
          open: onOpen,
          copy,
          paste,
        }}
      />
      {said === null ? null : (
        <div className="browser-told">
          <ToldLine told={said} />
        </div>
      )}
    </>
  )
}
