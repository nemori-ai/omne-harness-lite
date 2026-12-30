import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { FLOAT_GRIP_ATTRIBUTE, type FloatItem, type FloatNote } from '@omne-harness/shell-contract'
import {
  DEFAULT_PLACE,
  boxOf,
  clearOf,
  cornerOf,
  kept,
  placeAt,
  styleOf,
  type Box,
  type Extent,
  type FloatPlace,
  type FloatPlaces,
} from './float-place.ts'
import { useSlot } from './hooks.ts'
import { Item } from './item.tsx'
import type { ShellNote } from './say-note.ts'
import { floatNote, useNoteView, WindowNote } from './say-note-view.tsx'
import type { ShellState } from './state.ts'

const GRIP = { [FLOAT_GRIP_ATTRIBUTE]: '' } as const

/** How far a pressed pointer moves before the press is a drag and no longer a click. */
const DRAG_AFTER = 4

type Press = Readonly<{ pointer: number; x: number; y: number; grabX: number; grabY: number }>

type Room = Readonly<{ window: Extent; item: Extent }>

const extentOf = (element: Element): Extent => {
  const { width, height } = element.getBoundingClientRect()
  return { width, height }
}

const sameExtent = (was: Extent | undefined, now: Extent): boolean =>
  was?.width === now.width && was.height === now.height

const sameRoom = (was: Room | null, now: Room): boolean =>
  sameExtent(was?.window, now.window) && sameExtent(was?.item, now.item)

function useRoom(frame: React.RefObject<HTMLDivElement | null>): Room | null {
  const [room, setRoom] = useState<Room | null>(null)
  useLayoutEffect(() => {
    const element = frame.current
    const layer = element?.parentElement
    if (element == null || layer == null) return undefined
    const measure = (): void => {
      const now = { window: extentOf(layer), item: extentOf(element) }
      setRoom(was => (sameRoom(was, now) ? was : now))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(layer)
    observer.observe(element)
    return () => observer.disconnect()
  }, [frame])
  return room
}

const CONTROL =
  'a[href], button, input, select, textarea, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])'

function scrollsAway(element: Element): boolean {
  for (let at = element.parentElement; at !== null; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at)
    if ((overflowY === 'auto' || overflowY === 'scroll') && at.scrollHeight > at.clientHeight)
      return true
  }
  return false
}

const holdsControl = (node: Node): boolean =>
  node instanceof Element && (node.matches(CONTROL) || node.querySelector(CONTROL) !== null)

/** A control came or went, or a part of the page was shown or put away; words written into it are neither. */
const touchesControls = ({ type, addedNodes, removedNodes }: MutationRecord): boolean =>
  type === 'attributes' || [...addedNodes, ...removedNodes].some(holdsControl)

const sameBoxes = (was: readonly Box[], now: readonly Box[]): boolean =>
  was.length === now.length &&
  was.every(
    (box, at) =>
      box.left === now[at]?.left &&
      box.top === now[at]?.top &&
      box.width === now[at]?.width &&
      box.height === now[at]?.height,
  )

function fixedControls(layer: Element, left: number, width: number): Map<Element, Box> {
  const within = layer.getBoundingClientRect()
  const found = new Map<Element, Box>()
  for (const element of document.querySelectorAll<HTMLElement>(CONTROL)) {
    if (layer.contains(element) || element.closest('[inert]') !== null) continue
    const { left: x, top, width: w, height } = element.getBoundingClientRect()
    if (w === 0 || height === 0) continue
    const at = x - within.left
    if (at >= left + width || at + w <= left || scrollsAway(element)) continue
    found.set(element, { left: at, top: top - within.top, width: w, height })
  }
  return found
}

function useFixedControls(
  frame: React.RefObject<HTMLDivElement | null>,
  column: Readonly<{ left: number; width: number }> | null,
  windowHeight: number | undefined,
): readonly Box[] {
  const [controls, setControls] = useState<readonly Box[]>([])
  const left = column?.left
  const width = column?.width
  useLayoutEffect(() => {
    const layer = frame.current?.parentElement
    if (layer == null || left === undefined || width === undefined) {
      setControls(was => (was.length === 0 ? was : []))
      return undefined
    }
    let watched: ReadonlyMap<Element, Extent> = new Map()
    // Watching a thing tells its size at once: only a size other than the measured one asks for a measure.
    const resized =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(told => {
            if (told.some(({ target }) => !sameExtent(watched.get(target), extentOf(target)))) ask()
          })
    const watch = (found: ReadonlyMap<Element, Extent>): void => {
      for (const element of watched.keys()) if (!found.has(element)) resized?.unobserve(element)
      for (const element of found.keys()) if (!watched.has(element)) resized?.observe(element)
      watched = found
    }
    let asked = 0
    const measure = (): void => {
      asked = 0
      const found = fixedControls(layer, left, width)
      const boxes = [...found.values()]
      watch(found)
      setControls(was => (sameBoxes(was, boxes) ? was : boxes))
    }
    const ask = (): void => {
      if (asked === 0) asked = requestAnimationFrame(measure)
    }
    measure()
    const changed = new MutationObserver(records => {
      if (records.some(touchesControls)) ask()
    })
    changed.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: ['hidden', 'inert'],
    })
    return () => {
      cancelAnimationFrame(asked)
      changed.disconnect()
      resized?.disconnect()
    }
    // A control that keeps to the bottom edge moves with the height of the window and tells no size of its own.
  }, [frame, left, width, windowHeight])
  return controls
}

type Dragged = Readonly<{
  carry: (place: FloatPlace | null) => void
  drop: (place: FloatPlace) => void
}>

/** The frame is a surface a grip is dragged over, not a control: it listens, it has no feel of its own. */
function useDrag(frame: React.RefObject<HTMLDivElement | null>, dragged: Dragged): void {
  const told = useRef(dragged)
  useLayoutEffect(() => {
    told.current = dragged
  })
  useEffect(() => {
    const element = frame.current
    const layer = element?.parentElement
    if (element == null || layer == null) return undefined
    let press: Press | null = null
    let carried: FloatPlace | null = null
    let dropped = false
    const carry = (place: FloatPlace | null): void => {
      carried = place
      told.current.carry(place)
    }
    const move = (event: PointerEvent): void => {
      if (press === null || press.pointer !== event.pointerId) return
      if (event.buttons === 0) {
        release()
        carry(null)
        return
      }
      const far = Math.hypot(event.clientX - press.x, event.clientY - press.y) >= DRAG_AFTER
      if (carried === null && !far) return
      const within = layer.getBoundingClientRect()
      const point = {
        left: event.clientX - within.left - press.grabX,
        top: event.clientY - within.top - press.grabY,
      }
      carry(placeAt(point, within, extentOf(element)))
    }
    const up = (event: PointerEvent): void => {
      if (press?.pointer !== event.pointerId) return
      release()
      if (carried === null) return
      dropped = true
      told.current.drop(carried)
      carry(null)
    }
    const cancel = (event: PointerEvent): void => {
      if (press?.pointer !== event.pointerId) return
      release()
      carry(null)
    }
    // A pressed pointer leaves an item this small at once: what follows the press is heard on the window.
    const follow = (): void => {
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', cancel)
    }
    const release = (): void => {
      press = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
    }
    const down = (event: PointerEvent): void => {
      dropped = false
      const grip = (event.target as Element).closest(`[${FLOAT_GRIP_ATTRIBUTE}]`)
      if (grip === null || !element.contains(grip)) return
      if (event.button !== 0 || !event.isPrimary) return
      release()
      const box = element.getBoundingClientRect()
      const { pointerId: pointer, clientX: x, clientY: y } = event
      press = { pointer, x, y, grabX: x - box.left, grabY: y - box.top }
      follow()
    }
    const click = (event: MouseEvent): void => {
      if (!dropped) return
      dropped = false
      event.preventDefault()
      event.stopPropagation()
    }
    element.addEventListener('pointerdown', down)
    element.addEventListener('click', click, true)
    return () => {
      release()
      element.removeEventListener('pointerdown', down)
      element.removeEventListener('click', click, true)
    }
  }, [frame])
}

type FrameProps = Readonly<{
  item: FloatItem
  scope: string | undefined
  places: FloatPlaces
  note: FloatNote
}>

function Frame({ item, scope, places, note }: FrameProps) {
  const frame = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<FloatPlace | undefined>(() => places.read(item.id))
  const [carried, setCarried] = useState<FloatPlace | null>(null)
  const room = useRoom(frame)
  const clearing = place === undefined && carried === null && room !== null
  const controls = useFixedControls(
    frame,
    clearing ? boxOf(DEFAULT_PLACE, room.window, room.item) : null,
    room?.window.height,
  )
  useDrag(frame, {
    carry: setCarried,
    drop(at) {
      places.write(item.id, at)
      setPlace(at)
    },
  })
  const shown =
    carried ??
    place ??
    (room === null ? DEFAULT_PLACE : clearOf(DEFAULT_PLACE, room.window, room.item, controls))
  const drawn = room === null ? shown : kept(shown, room.window, room.item)
  const dragging = carried !== null
  const { close } = note
  useEffect(() => {
    if (dragging) close()
  }, [dragging, close])
  const mine: FloatNote = {
    ...note,
    toggle: element => {
      if (frame.current?.contains(element) === true) note.toggle(element)
    },
  }
  return (
    <div
      ref={frame}
      className="shell-float-item"
      data-float={item.id}
      data-dragging={dragging ? '' : undefined}
      style={styleOf(drawn)}
    >
      <Item
        quiet
        scope={scope}
        at={{ point: 'shell.float', id: item.id }}
        render={() =>
          item.render({ scope, grip: GRIP, corner: cornerOf(drawn), dragging, note: mine })
        }
      />
    </div>
  )
}

export type FloatProps = Readonly<{
  state: ShellState
  scope: string | undefined
  places: FloatPlaces
  inert: boolean
  note: ShellNote | null
  settings: () => void
}>

/** What floats over the application: the layer takes no pointer, the frame of each item and the note opened from one do. */
export function Float({ state, scope, places, inert, note, settings }: FloatProps) {
  const items = useSlot(state.slots, 'float')
  const view = useNoteView(note)
  const layer = useRef<HTMLDivElement>(null)
  const opened = view?.window?.id
  const gone = opened !== undefined && !items.some(item => item.id === opened)
  useEffect(() => {
    if (gone) note?.close(opened)
  }, [gone, note, opened])
  if (items.length === 0) return null
  return (
    <div ref={layer} className="shell-float" inert={inert}>
      {items.map(item => (
        <Frame
          key={item.id}
          item={item}
          scope={scope}
          places={places}
          note={floatNote(note, view, item.id)}
        />
      ))}
      {note !== null && view !== null && (
        <WindowNote note={note} view={view} layer={layer} settings={settings} />
      )}
    </div>
  )
}
