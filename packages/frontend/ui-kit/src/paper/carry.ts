import { useEffect, useState } from 'react'

import { moveBox, type PaperBox, type PaperCorner, type PaperPoint, resizeBox } from './geometry.ts'
import { type PaperFrame } from './paper-surface.tsx'
import { capture, pastSlop } from './pointer.ts'

export type PaperGesture = 'move' | 'resize'

export type PlaceBox = (box: PaperBox, gesture: PaperGesture) => void

type Grip = Readonly<{ gesture: 'move' } | { gesture: 'resize'; corner: PaperCorner }>

type Hold = Readonly<{
  grip: Grip
  pointer: number
  x: number
  y: number
  from: PaperBox
  lifted: boolean
  at: PaperBox
}>

type Sent = Readonly<{ from: PaperBox; at: PaperBox; waited: boolean }>

const KEY_DIRECTIONS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

export const KEY_SHORTCUTS = [
  'ArrowUp ArrowDown ArrowLeft ArrowRight',
  'Shift+ArrowUp Shift+ArrowDown Shift+ArrowLeft Shift+ArrowRight',
  'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight',
  'Alt+Shift+ArrowUp Alt+Shift+ArrowDown Alt+Shift+ArrowLeft Alt+Shift+ArrowRight',
].join(' ')

function landing(
  frame: PaperFrame,
  from: PaperBox,
  grip: Grip,
  by: PaperPoint,
  loose: boolean,
): PaperBox {
  const magnet = loose ? { ...frame.magnet, on: false } : frame.magnet
  return grip.gesture === 'move'
    ? moveBox(from, by, frame.sheet, magnet)
    : resizeBox(from, grip.corner, by, frame.sheet, frame.limits, magnet)
}

const pressed = (event: React.KeyboardEvent<HTMLElement>): boolean =>
  !event.altKey && (event.key === 'Enter' || event.key === ' ')

function arrowed(
  event: React.KeyboardEvent<HTMLElement>,
  direction: readonly [number, number],
  step: number,
): Readonly<{ grip: Grip; by: PaperPoint }> {
  const grip: Grip = event.shiftKey ? { gesture: 'resize', corner: 'se' } : { gesture: 'move' }
  const by = event.altKey ? 1 : step
  return { grip, by: { x: direction[0] * by, y: direction[1] * by } }
}

function same(one: PaperBox, other: PaperBox): boolean {
  return (
    one.x === other.x &&
    one.y === other.y &&
    one.width === other.width &&
    one.height === other.height
  )
}

type Handlers = Readonly<{
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void
  onPointerMove: (event: React.PointerEvent<HTMLElement>) => void
  onPointerUp: (event: React.PointerEvent<HTMLElement>) => void
  onPointerCancel: (event: React.PointerEvent<HTMLElement>) => void
}>

export function useCarry({
  box,
  frame,
  onPlace,
  onPress,
  resizable,
  pending,
}: {
  readonly box: PaperBox
  readonly frame: PaperFrame
  readonly onPlace: PlaceBox
  readonly onPress: (() => void) | undefined
  readonly resizable: boolean
  readonly pending: boolean | undefined
}): {
  readonly shown: PaperBox
  readonly gesture: PaperGesture | undefined
  readonly grip: (grip: Grip) => Handlers
  readonly onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void
} {
  const [hold, setHold] = useState<Hold | null>(null)
  const [sent, setSent] = useState<Sent | null>(null)
  const lifted = hold?.lifted === true
  const settled =
    sent !== null &&
    (same(box, sent.at) || !same(box, sent.from) || (sent.waited && pending !== true))
  if (settled) setSent(null)
  else if (sent !== null && pending === true && !sent.waited) setSent({ ...sent, waited: true })
  const place = (from: PaperBox, at: PaperBox, gesture: PaperGesture): void => {
    if (pending !== undefined) setSent({ from, at, waited: false })
    onPlace(at, gesture)
  }

  useEffect(() => {
    if (!lifted) return undefined
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setHold(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [lifted])

  const grip = (which: Grip): Handlers => ({
    onPointerDown: event => {
      if (event.button !== 0) return
      event.stopPropagation()
      setHold({
        grip: which,
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        from: box,
        lifted: false,
        at: box,
      })
    },
    onPointerMove: event => {
      if (hold === null || event.pointerId !== hold.pointer) return
      const by = { x: event.clientX - hold.x, y: event.clientY - hold.y }
      if (!hold.lifted && !pastSlop(by.x, by.y)) return
      if (!hold.lifted) capture(event.currentTarget, event.pointerId)
      const distance = { x: by.x / frame.scale, y: by.y / frame.scale }
      setHold({
        ...hold,
        lifted: true,
        at: landing(frame, hold.from, hold.grip, distance, event.altKey),
      })
    },
    onPointerUp: event => {
      if (hold === null || event.pointerId !== hold.pointer) return
      setHold(null)
      if (hold.lifted) place(hold.from, hold.at, hold.grip.gesture)
      else if (hold.grip.gesture === 'move') onPress?.()
    },
    onPointerCancel: event => {
      if (hold !== null && event.pointerId === hold.pointer) setHold(null)
    },
  })

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>): void => {
    if (event.metaKey || event.ctrlKey) return
    if (pressed(event)) {
      event.preventDefault()
      onPress?.()
      return
    }
    const direction = KEY_DIRECTIONS[event.key]
    if (direction === undefined) return
    event.preventDefault()
    if (event.shiftKey && !resizable) return
    const { grip: which, by } = arrowed(event, direction, frame.sheet.step)
    const next = landing(frame, box, which, by, event.altKey)
    if (!same(next, box)) place(box, next, which.gesture)
  }

  const rest = sent !== null && !settled ? sent.at : box
  return {
    shown: hold !== null && hold.lifted ? hold.at : rest,
    gesture: hold !== null && hold.lifted ? hold.grip.gesture : undefined,
    grip,
    onKeyDown,
  }
}
