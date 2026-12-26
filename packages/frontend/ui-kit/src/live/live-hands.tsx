import {
  useEffect,
  useRef,
  type ClipboardEvent,
  type CompositionEvent,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from 'react'
import { Textarea } from '../controls/textarea.tsx'
import { keyed as plainKey, pointed, wheeled, type LiveInput, type LiveKey } from './live-input.ts'

const AGAIN_MS = 450
const AGAIN_PX = 5

export type LiveHands<T = LiveInput> = Readonly<{
  mine: boolean
  scale: (box: DOMRect) => number
  onDo: (input: LiveInput | T) => void
  onBarred: () => void
  keyed?: (event: LiveKey) => LiveInput | T | null
}>

export function useLivePointer<T>(
  canvas: RefObject<HTMLCanvasElement | null>,
  keys: RefObject<HTMLTextAreaElement | null>,
  { mine, scale, onDo, onBarred }: LiveHands<T>,
) {
  const last = useRef({ at: 0, x: 0, y: 0, clicks: 0 })
  const at = (event: PointerEvent) => pointed(event, event.currentTarget.getBoundingClientRect())
  const turn = useRef<(event: WheelEvent) => void>(() => undefined)
  turn.current = event => {
    event.preventDefault()
    const box = canvas.current?.getBoundingClientRect()
    if (mine && box !== undefined) onDo(wheeled(event, box, scale(box)))
  }
  useEffect(() => {
    const element = canvas.current
    const wheel = (event: WheelEvent) => turn.current(event)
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
    onContextMenu: (event: MouseEvent) => event.preventDefault(),
  }
}

export function LiveKeys<T>({
  keys,
  hands,
  label,
  style,
}: Readonly<{
  keys: RefObject<HTMLTextAreaElement | null>
  hands: LiveHands<T>
  label: string
  style: CSSProperties
}>) {
  const { mine, onDo, keyed = plainKey } = hands
  const say = (act: 'text' | 'compose' | 'paste', text: string) => {
    if (mine) onDo({ act, text })
  }
  return (
    <Textarea
      ref={keys}
      className="omne-live-keys"
      aria-label={label}
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      disabled={!mine}
      style={style}
      onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
        event.stopPropagation()
        if (!mine || event.nativeEvent.isComposing || event.keyCode === 229) return
        const input = keyed(event)
        if (input === null) return
        event.preventDefault()
        onDo(input)
      }}
      onCompositionUpdate={(event: CompositionEvent) => say('compose', event.data)}
      onCompositionEnd={(event: CompositionEvent<HTMLTextAreaElement>) => {
        say(event.data === '' ? 'compose' : 'text', event.data)
        event.currentTarget.value = ''
      }}
      onInput={(event: FormEvent<HTMLTextAreaElement>) => {
        const { isComposing, data, inputType } = event.nativeEvent as InputEvent
        if (isComposing || inputType === 'insertCompositionText') return
        if (data !== null) say('text', data)
        event.currentTarget.value = ''
      }}
      onPaste={(event: ClipboardEvent) => {
        event.preventDefault()
        const text = event.clipboardData.getData('text/plain')
        if (text !== '') say('paste', text)
      }}
    />
  )
}
