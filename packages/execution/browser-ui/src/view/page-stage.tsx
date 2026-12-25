import { FOR_PERSON } from '@omne-harness/shell-contract'
import type { BrowserInput } from '@omne-harness/browser-protocol'
import {
  AgentMark,
  LiveKeys,
  LiveStage,
  LIVE_SHARE,
  operates,
  useLivePointer,
  useLiveRoom,
  type LiveHands,
  type LiveRoom,
  type StageWords,
} from '@omne-harness/ui-kit'
import { useRef, type RefObject } from 'react'
import { siteOf } from '../model/answers.ts'
import type { TabSightState } from '../model/tab-sight.ts'
import { pageKey } from '../model/typing.ts'
import { browserStage } from '../parts.ts'
import { PageQuestion, type Replies } from './page-question.tsx'

const CARET_LEAST = 16
const CARET_MOST = 40

const WORDS: StageWords = {
  reading: '正在打开画面',
  away: '和浏览器断开了，正在重新连上',
  closed: '这一页已经关了',
  refused: '你现在看不了这一页',
}

function caretStyle({ caret }: TabSightState, scale: number) {
  if (caret === null) return { left: 0, top: 0 }
  const height = Math.min(CARET_MOST, Math.max(CARET_LEAST, caret.height * scale))
  return { left: caret.x * scale, top: caret.y * scale, height }
}

/** The page as it is now. It takes the pointer and the keys while the person has it, and nothing at all otherwise. */
export function PageStage({
  state,
  canvas,
  keys,
  busy,
  onRoom,
  onBarred,
  replies,
}: Readonly<{
  state: TabSightState
  canvas: RefObject<HTMLCanvasElement | null>
  keys: RefObject<HTMLTextAreaElement | null>
  busy: boolean
  onRoom: (room?: LiveRoom) => void
  onBarred: () => void
  replies: Replies
}>) {
  const stage = useRef<HTMLDivElement>(null)
  const width = useLiveRoom(stage, onRoom)
  const { hold, face, link, agent, asked } = state
  const mine = operates(hold) && link === 'live'
  const scale = face === null || width === 0 ? 1 : width / face.width
  const hands: LiveHands<BrowserInput> = {
    mine,
    scale: () => scale,
    onDo: replies.act,
    onBarred,
    keyed: pageKey,
  }
  const pointer = useLivePointer(canvas, keys, hands)
  const watched = hold?.holder === 'agent' && !hold.locked && busy && link === 'live'
  return (
    <LiveStage
      stage={stage}
      canvas={canvas}
      size={face}
      tone={hold?.locked === true ? 'locked' : mine ? 'mine' : 'watching'}
      link={link}
      label={face === null ? '网页的画面' : `网页的画面：${face.title || face.url}`}
      words={WORDS}
      picture={{
        ...FOR_PERSON,
        style: { cursor: mine ? state.cursor : 'default' },
        ...pointer,
      }}
      over={
        <>
          {/* Laid where the caret of the page is, so an input method opens beside it. */}
          <LiveKeys
            keys={keys}
            hands={hands}
            label="往网页里打字"
            style={caretStyle(state, scale)}
          />
          {watched && agent !== null ? (
            <AgentMark
              left={agent.at.x / LIVE_SHARE}
              top={agent.at.y / LIVE_SHARE}
              data-pressed={String(agent.pressed)}
            />
          ) : null}
        </>
      }
      {...browserStage.props}
    >
      {asked === null || !mine ? null : (
        <PageQuestion
          key={asked.ask}
          question={asked.question}
          site={siteOf(face?.url ?? '')}
          scale={scale}
          {...replies}
        />
      )}
    </LiveStage>
  )
}
