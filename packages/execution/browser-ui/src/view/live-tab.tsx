import type { BrowserHoldView, BrowserTabView } from '@omne-harness/browser-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import { InlineNotice, NoticeLine } from '@omne-harness/ui-kit'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { sent, turnNotice, type Answer, type Told } from '../model/answers.ts'
import { operates } from '../model/tab-sight.ts'
import type { BrowserClient } from '../model/watch.ts'
import { goesOn, WatchedTab, type Screen } from '../model/watched-tab.ts'
import { HoldBar, type Turn } from './hold-bar.tsx'
import { PageBar } from './page-bar.tsx'
import { PageStage } from './page-stage.tsx'

const NUDGE_MS = 1_200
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

function turnOver(client: BrowserClient, turn: Turn, at: { tenant: TenantId; tab: string }) {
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

/** Points out the button that lets the person in, for as long as one takes to see it. */
function useNudge() {
  const button = useRef<HTMLButtonElement>(null)
  const over = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(over.current), [])
  const nudge = () => {
    const { current } = button
    if (current === null) return
    current.dataset['nudged'] = ''
    clearTimeout(over.current)
    over.current = setTimeout(() => delete current.dataset['nudged'], NUDGE_MS)
  }
  return { button, nudge }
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
  onTurned: (turn: Turn, answer: Answer) => void
  onOpen: (url: string) => void
}>) {
  const { tab } = view
  const canvas = useRef<HTMLCanvasElement>(null)
  const keys = useRef<HTMLTextAreaElement>(null)
  const [told, setTold] = useState<Told | null>(null)
  const [waiting, setWaiting] = useState<Turn | null>(null)
  const { button, nudge } = useNudge()
  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).catch(() => setTold(NOT_COPIED))
  }
  const [watched] = useState(() => {
    const screen: Screen = {
      draw(image, { width, height }) {
        const { current } = canvas
        if (current === null) return
        if (current.width !== width || current.height !== height)
          Object.assign(current, { width, height })
        current
          .getContext('2d', { alpha: false, desynchronized: true })
          ?.drawImage(image, 0, 0, width, height)
      },
      copied: copy,
    }
    return new WatchedTab({ client, tenant, tab, screen })
  })
  useEffect(() => () => watched.leave(), [watched])
  const state = useSyncExternalStore(watched.subscribe, watched.getState)
  const hold: BrowserHoldView = state.hold ?? view.hold
  const mine = operates(state.hold) && state.link === 'live'
  useEffect(() => {
    if (mine) keys.current?.focus({ preventScroll: true })
  }, [mine])
  const over = state.link === 'closed' || state.link === 'refused'
  const turn = async (which: Turn) => {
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
        <HoldBar
          hold={hold}
          busy={view.busy}
          waiting={waiting}
          take={button}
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
