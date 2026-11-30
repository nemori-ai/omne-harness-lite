import { FREE, OPEN, stepDock, type Dock, type DockEvent, type Edge } from './widget-dock.ts'

export type Point = Readonly<{ x: number; y: number }>
export type Rect = Readonly<{ x: number; y: number; width: number; height: number }>
export type Display = Readonly<{ id: number; workArea: Rect }>

export type Screens = Readonly<{
  all(): readonly Display[]
  primary(): Display
  nearest(point: Point): Display
  cursor(): Point
}>

export type Timer = Readonly<{ now(): number; after(ms: number, run: () => void): () => void }>

export type WidgetWindow = Readonly<{
  place(bounds: Rect): void
  show(): void
  close(): void
  gone(): boolean
}>

/** Where a widget is kept on this device: which screen, how far along its work area, and the edge it is on. */
export type Place = Readonly<{ display?: number; rx?: number; ry?: number; edge?: Edge | null }>

export type Asked = Readonly<{
  key: string
  title: string
  width: number
  height: number
  edge: Edge
}>

export const SNAP_PX = 24
export const TAB_PX = 10
export const NEAR_PX = 40
export const MARGIN_PX = 12
export const REST_MS = 140
export const LEAVE_MS = 350
export const GRIP_SETTLE_MS = 80
export const GRIP_SILENT_MS = 1_000
export const POLL_MS = { drag: 16, near: 40, idle: 90 } as const
/** How long a window takes between open and tucked. */
export const FOLD_MS = 138

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)
const ratio = (offset: number, span: number) => (span <= 0 ? 0 : clamp(offset / span, 0, 1))
const inside = (rect: Rect, point: Point, grow = 0) =>
  point.x >= rect.x - grow &&
  point.x < rect.x + rect.width + grow &&
  point.y >= rect.y - grow &&
  point.y < rect.y + rect.height + grow

type Placed = Readonly<{ display: Display; edge: Edge | null; bounds: Rect }>

/** Where a widget goes: where this device kept it on a screen still there; otherwise flush to its own edge. */
export function placeOf(asked: Asked, kept: Place | undefined, screens: Screens): Placed {
  const found = screens.all().find(each => each.id === kept?.display)
  const known = found !== undefined
  const display =
    found ?? (kept === undefined ? screens.nearest(screens.cursor()) : screens.primary())
  const area = display.workArea
  const width = Math.min(asked.width, area.width)
  const height = Math.min(asked.height, area.height)
  const edge = known ? (kept?.edge ?? null) : asked.edge
  const y =
    known && kept?.ry !== undefined
      ? area.y + kept.ry * (area.height - height)
      : area.y + Math.min(MARGIN_PX, area.height - height)
  const x =
    edge === 'left'
      ? area.x
      : edge === 'right'
        ? area.x + area.width - width
        : area.x + (kept?.rx ?? 0) * (area.width - width)
  return { display, edge, bounds: { x: Math.round(x), y: Math.round(y), width, height } }
}

export function placeAt(bounds: Rect, display: Display, edge: Edge | null): Place {
  const area = display.workArea
  return {
    display: display.id,
    rx: ratio(bounds.x - area.x, area.width - bounds.width),
    ry: ratio(bounds.y - area.y, area.height - bounds.height),
    edge,
  }
}

export function edgeNear(bounds: Rect, area: Rect): Edge | null {
  if (bounds.x - area.x <= SNAP_PX) return 'left'
  if (area.x + area.width - (bounds.x + bounds.width) <= SNAP_PX) return 'right'
  return null
}

function settled(bounds: Rect, area: Rect, edge: Edge | null): Rect {
  const y = clamp(bounds.y, area.y, area.y + area.height - bounds.height)
  if (edge === 'left') return { ...bounds, x: area.x, y }
  if (edge === 'right') return { ...bounds, x: area.x + area.width - bounds.width, y }
  return { ...bounds, x: clamp(bounds.x, area.x, area.x + area.width - bounds.width), y }
}

const tabOf = (bounds: Rect, area: Rect, edge: Edge | null): Rect => ({
  ...bounds,
  x: edge === 'left' ? area.x : area.x + area.width - TAB_PX,
  width: TAB_PX,
})

type Fold = Readonly<{ from: Rect; to: Rect; at: number }>

type Moving = {
  readonly window: WidgetWindow
  asked: Asked
  dock: Dock
  edge: Edge | null
  display: Display
  full: Rect
  drawn: Rect
  fold: Fold | undefined
  insideSince: number | undefined
  outsideSince: number | undefined
  wasInside: boolean
}

type Grip = {
  readonly key: string
  readonly offset: Point
  readonly at: number
  heard: number
  cursor: Point
  stillSince: number
}

const shown = (one: Moving): Rect =>
  one.dock.look === 'tucked' ? tabOf(one.full, one.display.workArea, one.edge) : one.full

const same = (a: Rect, b: Rect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

const lerp = (from: number, to: number, t: number) => from + (to - from) * t
const ease = (t: number) => 1 - (1 - t) ** 3

function between(from: Rect, to: Rect, t: number): Rect {
  const x = Math.round(lerp(from.x, to.x, t))
  const y = Math.round(lerp(from.y, to.y, t))
  return {
    x,
    y,
    width: Math.round(lerp(from.x + from.width, to.x + to.width, t)) - x,
    height: Math.round(lerp(from.y + from.height, to.y + to.height, t)) - y,
  }
}

function put(one: Moving, target: Rect): void {
  one.fold = undefined
  one.drawn = target
  one.window.place(target)
}

function advance(one: Moving, now: number): void {
  const fold = one.fold
  if (fold === undefined) return
  const t = Math.min(1, (now - fold.at) / FOLD_MS)
  if (t >= 1) return put(one, fold.to)
  one.drawn = between(fold.from, fold.to, ease(t))
  one.window.place(one.drawn)
}

function step(one: Moving, event: DockEvent, foldTo: (one: Moving, target: Rect) => void): void {
  const before = one.dock.look
  one.dock = stepDock(one.dock, event)
  if (one.dock.look === before) return
  one.insideSince = undefined
  one.outsideSince = undefined
  one.wasInside = false
  if (one.dock.look !== 'hidden') foldTo(one, shown(one))
}

/** A tab opens after the cursor rested on it; an open widget tucks after the cursor came in and left. */
function hover(
  one: Moving,
  cursor: Point,
  now: number,
  next: (one: Moving, event: DockEvent) => void,
): void {
  const within = inside(shown(one), cursor)
  if (one.dock.look === 'tucked') {
    one.insideSince = within ? (one.insideSince ?? now) : undefined
    if (one.insideSince !== undefined && now - one.insideSince >= REST_MS)
      next(one, { kind: 'rest' })
    return
  }
  if (one.dock.look !== 'open') return
  if (within) {
    one.wasInside = true
    one.outsideSince = undefined
    next(one, { kind: 'entered' })
    return
  }
  if (!one.wasInside) return
  one.outsideSince ??= now
  if (now - one.outsideSince >= LEAVE_MS) next(one, { kind: 'left' })
}

function moved(
  asked: Asked,
  place: Place | undefined,
  screens: Screens,
  window: WidgetWindow,
): Moving {
  const { display, edge, bounds } = placeOf(asked, place, screens)
  return {
    window,
    asked,
    dock: edge === null ? FREE : OPEN,
    edge,
    display,
    full: bounds,
    drawn: bounds,
    fold: undefined,
    insideSince: undefined,
    outsideSince: undefined,
    wasInside: false,
  }
}

function replaced(one: Moving, screens: Screens, asked: Asked = one.asked): Moving {
  one.asked = asked
  const placed = placeOf(one.asked, placeAt(one.full, one.display, one.edge), screens)
  one.display = placed.display
  one.edge = placed.edge
  one.full = placed.bounds
  one.dock = placed.edge === null ? FREE : one.dock.look === 'free' ? OPEN : one.dock
  one.fold = undefined
  one.drawn = shown(one)
  one.window.place(one.drawn)
  return one
}

export type DeskMotion = Readonly<{
  add(key: string, asked: Asked, kept: Place | undefined, window: WidgetWindow): void
  update(key: string, asked: Asked): void
  remove(key: string): Place | undefined
  grip(key: string): void
  drop(key: string): void
  /** The host page said something: a lifted widget is still held by a live page. */
  heard(): void
  /** The shortcut: summons every widget, or lets go of them when they are held already. */
  summonOrRelease(): void
  displaysChanged(): void
  clear(): void
}>

export function deskMotion(
  screens: Screens,
  timer: Timer,
  keep: (key: string, place: Place) => void,
  moves: () => boolean = () => true,
): DeskMotion {
  const moving = new Map<string, Moving>()
  let grip: Grip | undefined
  let cancel: (() => void) | undefined

  const kept = (key: string, one: Moving) => keep(key, placeAt(one.full, one.display, one.edge))

  const foldTo = (one: Moving, target: Rect): void => {
    if (!moves() || same(one.drawn, target)) return put(one, target)
    one.fold = { from: one.drawn, to: target, at: timer.now() }
    schedule()
  }
  const next = (one: Moving, event: DockEvent): void => step(one, event, foldTo)

  const finishDrop = (): void => {
    const held = grip
    grip = undefined
    const one = held === undefined ? undefined : moving.get(held.key)
    if (held === undefined || one === undefined) return
    const display = screens.nearest(screens.cursor())
    const edge = edgeNear(one.full, display.workArea)
    one.display = display
    one.edge = edge
    one.full = settled(one.full, display.workArea, edge)
    next(one, { kind: 'drop', edge })
    put(one, shown(one))
    kept(held.key, one)
  }

  const follow = (held: Grip, now: number): void => {
    const one = moving.get(held.key)
    if (one === undefined) return void (grip = undefined)
    const cursor = screens.cursor()
    if (cursor.x !== held.cursor.x || cursor.y !== held.cursor.y) {
      held.cursor = cursor
      held.stillSince = now
    }
    one.full = { ...one.full, x: cursor.x - held.offset.x, y: cursor.y - held.offset.y }
    put(one, one.full)
    if (now - held.heard >= GRIP_SILENT_MS && now - held.stillSince >= GRIP_SILENT_MS) finishDrop()
  }

  const watched = () =>
    [...moving.values()].filter(one => one.dock.look === 'open' || one.dock.look === 'tucked')

  const tick = (): void => {
    cancel = undefined
    const now = timer.now()
    for (const one of moving.values()) advance(one, now)
    if (grip !== undefined) follow(grip, now)
    else {
      const cursor = screens.cursor()
      for (const one of watched()) hover(one, cursor, now, next)
    }
    schedule()
  }

  function schedule(): void {
    cancel?.()
    cancel = undefined
    const docked = watched()
    const folding = [...moving.values()].some(one => one.fold !== undefined)
    if (grip === undefined && docked.length === 0 && !folding) return
    const cursor = screens.cursor()
    const near = docked.some(one => one.dock.look === 'open' || inside(shown(one), cursor, NEAR_PX))
    cancel = timer.after(
      grip !== undefined || folding ? POLL_MS.drag : near ? POLL_MS.near : POLL_MS.idle,
      tick,
    )
  }

  const settleGrip = (): void => {
    if (grip !== undefined) finishDrop()
  }

  return {
    add(key, asked, place, window) {
      const one = moved(asked, place, screens, window)
      moving.set(key, one)
      put(one, one.full)
      window.show()
      schedule()
    },
    update(key, asked) {
      const one = moving.get(key)
      if (one !== undefined) kept(key, replaced(one, screens, asked))
    },
    remove(key) {
      if (grip?.key === key) grip = undefined
      const one = moving.get(key)
      moving.delete(key)
      schedule()
      return one === undefined ? undefined : placeAt(one.full, one.display, one.edge)
    },
    grip(key) {
      const one = moving.get(key)
      if (one === undefined || (one.dock.look !== 'free' && one.dock.look !== 'open')) return
      settleGrip()
      const cursor = screens.cursor()
      const now = timer.now()
      one.edge = null
      grip = {
        key,
        offset: { x: cursor.x - one.full.x, y: cursor.y - one.full.y },
        at: now,
        heard: now,
        cursor,
        stillSince: now,
      }
      schedule()
    },
    drop(key) {
      if (grip?.key !== key || timer.now() - grip.at < GRIP_SETTLE_MS) return
      finishDrop()
      schedule()
    },
    heard() {
      if (grip !== undefined) grip.heard = timer.now()
    },
    summonOrRelease() {
      settleGrip()
      const cursor = screens.cursor()
      const held = [...moving.values()].some(one => one.dock.held)
      for (const one of moving.values())
        next(
          one,
          held ? { kind: 'release', inside: inside(shown(one), cursor) } : { kind: 'summon' },
        )
      schedule()
    },
    displaysChanged() {
      settleGrip()
      for (const [key, one] of moving) kept(key, replaced(one, screens))
      schedule()
    },
    clear() {
      grip = undefined
      moving.clear()
      cancel?.()
      cancel = undefined
    },
  }
}
