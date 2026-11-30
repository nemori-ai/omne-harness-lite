import type { CanvasBody, CanvasItemBody } from '@omne-harness/canvas-protocol'
import {
  PaperSpot,
  usePaperAt,
  type PaperBox,
  type PaperPoint,
  type PaperView,
} from '@omne-harness/ui-kit'
import { useCallback, useEffect, useRef, useState, type JSX, type RefObject } from 'react'
import type { Placed, Size, Spot } from '../model/commands.ts'
import { fitSize, itemBox, pileBox, type Sheet } from '../model/sheet.ts'
import { canvasMark } from '../parts.ts'
import type { CanvasPlacing, CanvasReference } from '../points.ts'
import type { Dropped } from './intake.tsx'

/** How long a thing pointed out after `no-change` stays marked. */
export const FOUND_MS = 1500

/** Opened from the keyboard, the finder is written this far below the middle of the view, clear of the seat there. */
export const BELOW_MIDDLE = 64

export type Place = (
  reference: CanvasReference,
  near: Spot | undefined,
  size?: Size,
) => Promise<Placed>

/** Puts one reference near a spot fixed beforehand (none: a taken one goes back where it was), with any size given. */
export type PlaceNear = (reference: CanvasReference, placing?: CanvasPlacing) => Promise<Placed>

type Looking = Readonly<{ view: PaperView; look: (next: PaperView) => void }>

type Opened = Readonly<{ at: PaperPoint; docked: boolean }>

export type Aim = Readonly<{ kind: 'item' | 'pile'; id: string }> | Readonly<{ kind: 'paper' }>

const middle = (box: PaperBox): PaperPoint => ({
  x: Math.round(box.x + box.width / 2),
  y: Math.round(box.y + box.height / 2),
})

function boxOf(canvas: CanvasBody, sheet: Sheet, item: CanvasItemBody): PaperBox {
  const pile = canvas.piles.find(one => one.id === item.pile)
  return pile === undefined ? itemBox(item, sheet) : pileBox(pile, sheet)
}

/** The finder, the files dropped, and the thing pointed out: what the sheet draws over what lies on it. */
export function useLayers(
  deps: Readonly<{ canvas: CanvasBody; sheet: Sheet; looking: Looking; place: Place }>,
) {
  const { sheet, looking } = deps
  const [finder, setFinder] = useState<Opened | undefined>(undefined)
  const opener = useRef<Element | null>(null)
  const [dropped, setDropped] = useState<readonly Dropped[]>([])
  const [found, setFound] = useState<PaperBox | undefined>(undefined)
  const latest = useRef(deps)
  latest.current = deps
  useEffect(() => {
    if (found === undefined) return undefined
    const timer = setTimeout(() => setFound(undefined), FOUND_MS)
    return () => clearTimeout(timer)
  }, [found])
  const placeNear = useCallback(
    (near: Spot | undefined): PlaceNear =>
      async (reference, placing) => {
        const given = placing?.size
        const size = given === undefined ? undefined : fitSize(given, latest.current.canvas)
        const placed = await latest.current.place(reference, near, size)
        if (placed.kind !== 'there') return placed
        const now = latest.current
        const box = boxOf(now.canvas, now.sheet, placed.item)
        now.looking.look({ ...middle(box), zoom: now.looking.view.zoom })
        setFound(box)
        return placed
      },
    [],
  )
  const centre = (): PaperPoint => ({
    x: Math.max(0, Math.min(sheet.width, Math.round(looking.view.x))),
    y: Math.max(0, Math.min(sheet.height, Math.round(looking.view.y) + BELOW_MIDDLE)),
  })
  return {
    finder,
    dropped,
    found,
    placeNear,
    open(at: PaperPoint | undefined, from: Element | null, docked = false): void {
      opener.current = from
      setFinder({ at: at ?? centre(), docked })
    },
    closeFinder: useCallback((refocus: boolean) => {
      const from = opener.current
      opener.current = null
      setFinder(undefined)
      if (refocus && from instanceof HTMLElement && from.isConnected) from.focus()
    }, []),
    drop(files: readonly File[], at: PaperPoint): void {
      setDropped(was => [...was, { id: crypto.randomUUID(), at, files }])
    },
    closeDrop(id: string): void {
      setDropped(was => was.filter(one => one.id !== id))
    },
  }
}

function aimed(root: HTMLElement, canvas: CanvasBody, aim: Aim): HTMLElement | null {
  if (aim.kind === 'paper') return root.querySelector<HTMLElement>('.omne-paper-surface')
  const pile = aim.kind === 'pile' ? aim.id : canvas.items.find(one => one.id === aim.id)?.pile
  const thing = root.querySelector(
    typeof pile === 'string' ? `[data-pile="${pile}"]` : `[data-item="${aim.id}"]`,
  )
  return (
    thing?.querySelector<HTMLElement>('[data-slot="paper-handle"], button:not([disabled])') ?? null
  )
}

export const aimOf = (item: CanvasItemBody): Aim =>
  item.pile === null ? { kind: 'item', id: item.id } : { kind: 'pile', id: item.pile }

const lost = (): boolean =>
  document.activeElement === null || document.activeElement === document.body

export function useFocusAim(root: RefObject<HTMLElement | null>, canvas: CanvasBody) {
  const aim = useRef<Aim | undefined>(undefined)
  useEffect(() => {
    const drop = (): void => {
      aim.current = undefined
    }
    window.addEventListener('keydown', drop, true)
    window.addEventListener('pointerdown', drop, true)
    return () => {
      window.removeEventListener('keydown', drop, true)
      window.removeEventListener('pointerdown', drop, true)
    }
  }, [])
  useEffect(() => {
    const element = root.current
    if (aim.current === undefined || element === null || !lost()) return
    const target = aimed(element, canvas, aim.current) ?? aimed(element, canvas, { kind: 'paper' })
    aim.current = undefined
    target?.focus()
  })
  return useCallback((next: Aim): void => {
    aim.current = next
  }, [])
}

function writing(element: Element | null): boolean {
  return (
    element instanceof HTMLElement &&
    (element.isContentEditable ||
      element.closest('input, textarea, select, [contenteditable="true"]') !== null)
  )
}

const asksFinder = (event: KeyboardEvent): boolean =>
  event.key === '@' &&
  !event.defaultPrevented &&
  !event.isComposing &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.altKey

/** `@` opens the finder while the sheet is shown and nothing is written in: at the pointer on bare paper, else mid-view. */
export function FinderKey(
  props: Readonly<{
    root: RefObject<HTMLElement | null>
    pointer: RefObject<PaperPoint | undefined>
    closed: boolean
    open: (at: PaperPoint | undefined, opener: Element | null) => void
  }>,
): null {
  const paperAt = usePaperAt()
  const latest = useRef({ ...props, paperAt })
  latest.current = { ...props, paperAt }
  useEffect(() => {
    const keydown = (event: KeyboardEvent): void => {
      if (!asksFinder(event)) return
      const now = latest.current
      const element = now.root.current
      if (!now.closed || element === null || element.closest('[inert]') !== null) return
      if (writing(document.activeElement)) return
      event.preventDefault()
      const pointer = now.pointer.current
      now.open(pointer === undefined ? undefined : now.paperAt(pointer), document.activeElement)
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [])
  return null
}

export function FoundMark({ box }: Readonly<{ box: PaperBox }>): JSX.Element {
  return (
    <PaperSpot at={middle(box)} className="canvas-found-spot">
      <div
        className="canvas-found"
        {...canvasMark.props}
        style={{ width: box.width, height: box.height }}
      />
    </PaperSpot>
  )
}

/** Over bare paper the pointer says where `@` opens the finder; over anything else it says nothing. */
export function bareAt(event: React.PointerEvent): PaperPoint | undefined {
  const target = event.target
  if (!(target instanceof Element)) return undefined
  if (target.closest('.omne-paper-surface') === null) return undefined
  if (target.closest('[data-paper-item]') !== null) return undefined
  return { x: event.clientX, y: event.clientY }
}
