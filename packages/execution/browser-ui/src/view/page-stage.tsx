import type { BrowserInput } from '@omne-harness/browser-protocol'
import { LoadingState, Textarea, useSettleCue } from '@omne-harness/ui-kit'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { siteOf } from '../model/answers.ts'
import { operates, type Link, type TabSightState } from '../model/tab-sight.ts'
import { keyed, pointed, wheeled } from '../model/typing.ts'
import type { Room } from '../model/watched-tab.ts'
import { browserStage } from '../parts.ts'
import { PageQuestion, type Replies } from './page-question.tsx'

const SHARE = 10_000
const SETTLED_MS = 80
/** Presses this close in time and place are one press more than the last. */
const AGAIN_MS = 450
const AGAIN_PX = 5
const CARET_LEAST = 16
const CARET_MOST = 40

const VEILS: Readonly<Partial<Record<Link, string>>> = {
  away: '和浏览器断开了，正在重新连上',
  closed: '这一页已经关了',
  refused: '你现在看不了这一页',
}

/** The room of the stage, told once it has settled; undefined while nobody can see it. */
function useRoom(stage: RefObject<HTMLElement | null>, onRoom: (room?: Room) => void): number {
  const [width, setWidth] = useState(0)
  const told = useRef(onRoom)
  told.current = onRoom
  useLayoutEffect(() => {
    const element = stage.current
    if (element === null) return undefined
    let later: ReturnType<typeof setTimeout> | undefined
    const tell = () => {
      const { clientWidth: width, clientHeight: height } = element
      const seen = width * height > 0 && document.visibilityState === 'visible'
      const pixels = Math.round(width * window.devicePixelRatio)
      told.current(seen ? { width, height, pixels } : undefined)
    }
    const changed = () => {
      setWidth(element.clientWidth)
      clearTimeout(later)
      later = setTimeout(tell, SETTLED_MS)
    }
    setWidth(element.clientWidth)
    tell()
    const observer = new ResizeObserver(changed)
    observer.observe(element)
    document.addEventListener('visibilitychange', tell)
    return () => {
      clearTimeout(later)
      observer.disconnect()
      document.removeEventListener('visibilitychange', tell)
    }
  }, [stage])
  return width
}

function AgentHand({ at, pressed }: NonNullable<TabSightState['agent']>) {
  const where = {
    left: `${String((at.x / SHARE) * 100)}%`,
    top: `${String((at.y / SHARE) * 100)}%`,
  }
  return (
    <span className="browser-agent" data-pressed={pressed} style={where}>
      agent
    </span>
  )
}

type Hands = Readonly<{
  mine: boolean
  scale: number
  onDo: (input: BrowserInput) => void
  /** Someone touches a page that is not in their hands. */
  onBarred: () => void
}>

/** The pointer over the picture: every press, turn and move of it, while the page is the person's. */
function usePointer(
  canvas: RefObject<HTMLCanvasElement | null>,
  keys: RefObject<HTMLTextAreaElement | null>,
  { mine, scale, onDo, onBarred }: Hands,
) {
  const last = useRef({ at: 0, x: 0, y: 0, clicks: 0 })
  const at = (event: PointerEvent) => pointed(event, event.currentTarget.getBoundingClientRect())
  const turn = useRef<(event: WheelEvent) => void>(() => undefined)
  turn.current = event => {
    event.preventDefault()
    const box = canvas.current?.getBoundingClientRect()
    if (mine && box !== undefined) onDo(wheeled(event, box, scale))
  }
  useEffect(() => {
    const element = canvas.current
    const wheel = (event: WheelEvent) => turn.current(event)
    // Only a listener that may stop the scroll keeps the panel behind the page still.
    element?.addEventListener('wheel', wheel, { passive: false })
    return () => element?.removeEventListener('wheel', wheel)
  }, [canvas])
  const button = (event: PointerEvent) => (event.button === 2 ? 'right' : 'left')
  const up = (event: PointerEvent) => {
    if (mine) onDo({ act: 'up', button: button(event), clicks: last.current.clicks, ...at(event) })
  }
  return {
    onPointerDown(event: PointerEvent) {
      if (event.button !== 0 && event.button !== 2) return
      event.preventDefault()
      if (!mine) {
        onBarred()
        return
      }
      keys.current?.focus({ preventScroll: true })
      event.currentTarget.setPointerCapture(event.pointerId)
      const { clientX: x, clientY: y, timeStamp } = event
      const before = last.current
      const near = Math.hypot(x - before.x, y - before.y) < AGAIN_PX
      const clicks = near && timeStamp - before.at < AGAIN_MS ? before.clicks + 1 : 1
      last.current = { at: timeStamp, x, y, clicks }
      onDo({ act: 'down', button: button(event), clicks, ...at(event) })
    },
    onPointerMove(event: PointerEvent) {
      if (mine) onDo({ act: 'move', ...at(event) })
    },
    onPointerUp: up,
    onPointerCancel: up,
  }
}

/** The field the person types in, laid where the caret of the page is, so an input method opens beside it. */
function useTyping({ mine, onDo }: Hands) {
  const say = (act: 'text' | 'compose' | 'paste', text: string) => {
    if (mine) onDo({ act, text })
  }
  return {
    onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
      // The keys of the page are not those of the shell around it.
      event.stopPropagation()
      if (!mine || event.nativeEvent.isComposing || event.keyCode === 229) return
      const input = keyed(event)
      if (input === null) return
      event.preventDefault()
      onDo(input)
    },
    onCompositionUpdate(event: React.CompositionEvent) {
      say('compose', event.data)
    },
    onCompositionEnd(event: React.CompositionEvent<HTMLTextAreaElement>) {
      say(event.data === '' ? 'compose' : 'text', event.data)
      event.currentTarget.value = ''
    },
    onInput(event: React.FormEvent<HTMLTextAreaElement>) {
      const { isComposing, data, inputType } = event.nativeEvent as InputEvent
      if (isComposing || inputType === 'insertCompositionText') return
      if (data !== null) say('text', data)
      event.currentTarget.value = ''
    },
    onPaste(event: React.ClipboardEvent) {
      event.preventDefault()
      const text = event.clipboardData.getData('text/plain')
      if (text !== '') say('paste', text)
    },
  }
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
  onRoom: (room?: Room) => void
  onBarred: () => void
  replies: Replies
}>) {
  const stage = useRef<HTMLDivElement>(null)
  const width = useRoom(stage, onRoom)
  const { hold, face, link, agent, asked } = state
  const mine = operates(hold) && link === 'live'
  const scale = face === null || width === 0 ? 1 : width / face.width
  const hands = { mine, scale, onDo: replies.act, onBarred }
  const pointer = usePointer(canvas, keys, hands)
  const typing = useTyping(hands)
  const veil = VEILS[link]
  const shape =
    face === null ? {} : { aspectRatio: `${String(face.width)} / ${String(face.height)}` }
  const watched = hold?.holder === 'agent' && !hold.locked && busy && link === 'live'
  const tone = hold?.locked === true ? 'locked' : mine ? 'mine' : 'watching'
  useSettleCue(stage, tone)
  return (
    <div
      ref={stage}
      className="browser-stage"
      data-tone={tone}
      data-link={link}
      {...browserStage.props}
    >
      <div className="browser-page" style={shape}>
        <canvas
          ref={canvas}
          className="browser-picture"
          role="img"
          aria-label={face === null ? '网页的画面' : `网页的画面：${face.title || face.url}`}
          style={{ cursor: mine ? state.cursor : 'default' }}
          onContextMenu={event => event.preventDefault()}
          {...pointer}
        />
        <Textarea
          ref={keys}
          className="browser-keys"
          aria-label="往网页里打字"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          disabled={!mine}
          style={caretStyle(state, scale)}
          {...typing}
        />
        {watched && agent !== null ? <AgentHand {...agent} /> : null}
      </div>
      {asked === null || !mine ? null : (
        <PageQuestion
          key={asked.ask}
          question={asked.question}
          site={siteOf(face?.url ?? '')}
          scale={scale}
          {...replies}
        />
      )}
      {link === 'reading' ? <LoadingState label="正在打开画面" /> : null}
      {veil === undefined ? null : (
        <p className="browser-veil" role="status">
          {veil}
        </p>
      )}
    </div>
  )
}
