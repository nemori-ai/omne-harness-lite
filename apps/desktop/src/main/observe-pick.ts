import type { Region, ScreenWindow } from '@omne-harness/screen'
import { contains, coveringOf, lookable } from './window-at.ts'

/** How long the picking layer stays after a pick with shift held, waiting for the page to ask for the next lend. */
export const LINGER_MS = 1500

export type Hover =
  | Readonly<{ kind: 'window'; window: ScreenWindow; covering: readonly Region[] }>
  | Readonly<{ kind: 'own' }>
  | Readonly<{ kind: 'none' }>

export type PickState =
  | Readonly<{ kind: 'shut' }>
  | Readonly<{ kind: 'picking'; waiting: readonly string[] }>
  | Readonly<{ kind: 'lingering' }>

export type PickEvent =
  | Readonly<{ kind: 'asked'; lend: string }>
  | Readonly<{ kind: 'clicked'; hover: Hover; more: boolean }>
  | Readonly<{ kind: 'escaped' }>
  | Readonly<{ kind: 'lend-ended'; lend: string }>
  | Readonly<{ kind: 'linger-over' }>

export type PickEffect =
  | Readonly<{ kind: 'open' }>
  | Readonly<{ kind: 'shut' }>
  | Readonly<{ kind: 'linger' }>
  | Readonly<{ kind: 'chosen'; lend: string; window: ScreenWindow; more: boolean }>
  | Readonly<{ kind: 'not-chosen'; lend: string }>

export type PickStepped = Readonly<{ state: PickState; effects: readonly PickEffect[] }>

export const SHUT: PickState = { kind: 'shut' }
const LINGERING: PickState = { kind: 'lingering' }
const CLOSE: PickEffect = { kind: 'shut' }

/** What the pointer is over: the frontmost window that holds it, unless that one is this application's own. */
export function hoverAt(
  listed: readonly ScreenWindow[],
  at: Readonly<{ x: number; y: number }>,
  ownPid: number,
): Hover {
  const window = listed.find(each => lookable(each) && contains(each.bounds, at))
  if (window === undefined) return { kind: 'none' }
  if (window.pid === ownPid) return { kind: 'own' }
  return { kind: 'window', window, covering: coveringOf(listed, window) }
}

const stays = (state: PickState): PickStepped => ({ state, effects: [] })

function picked(waiting: readonly string[], window: ScreenWindow, more: boolean): PickStepped {
  const [lend = '', ...rest] = waiting
  const chosen: PickEffect = { kind: 'chosen', lend, window, more }
  if (rest.length > 0) return { state: { kind: 'picking', waiting: rest }, effects: [chosen] }
  return more
    ? { state: LINGERING, effects: [chosen, { kind: 'linger' }] }
    : { state: SHUT, effects: [chosen, CLOSE] }
}

const givenUp = (waiting: readonly string[]): PickStepped => ({
  state: SHUT,
  effects: [...waiting.map(lend => ({ kind: 'not-chosen', lend }) as const), CLOSE],
})

function whilePicking(waiting: readonly string[], event: PickEvent): PickStepped {
  const here: PickState = { kind: 'picking', waiting }
  if (event.kind === 'asked') return stays({ kind: 'picking', waiting: [...waiting, event.lend] })
  if (event.kind === 'escaped') return givenUp(waiting)
  if (event.kind === 'clicked') {
    if (event.hover.kind === 'own') return givenUp(waiting)
    return event.hover.kind === 'none'
      ? stays(here)
      : picked(waiting, event.hover.window, event.more)
  }
  if (event.kind !== 'lend-ended') return stays(here)
  const left = waiting.filter(lend => lend !== event.lend)
  return left.length === 0 ? { state: SHUT, effects: [CLOSE] } : stays({ ...here, waiting: left })
}

/** The picking layer as one reduction: lends wait in the order they asked, and the person's click serves the first. */
export function pickStepped(state: PickState, event: PickEvent): PickStepped {
  if (state.kind === 'picking') return whilePicking(state.waiting, event)
  if (event.kind === 'asked')
    return {
      state: { kind: 'picking', waiting: [event.lend] },
      effects: state.kind === 'shut' ? [{ kind: 'open' }] : [],
    }
  if (state.kind === 'shut' || event.kind === 'lend-ended') return stays(state)
  const leaves =
    event.kind === 'escaped' ||
    event.kind === 'linger-over' ||
    (event.kind === 'clicked' && event.hover.kind === 'own')
  return leaves ? { state: SHUT, effects: [CLOSE] } : stays(state)
}

type At = Readonly<{ x: number; y: number }>

/** Everything the host draws for the observation port, in the points of the whole desk. */
export type Whole = Readonly<{
  app: string
  pick: Readonly<{ why: string; at: At | null; hover: Hover | null }> | null
  marks: readonly Readonly<{
    lend: string
    bounds: Region | undefined
    covering: readonly Region[]
    look: 'watching' | 'paused'
    /** Where the page pointed inside this window, in fractions of it, and what it called it. */
    point?: Readonly<{ x: number; y: number; words: string }>
  }>[]
}>

export type HoverView =
  | Readonly<{ kind: 'window'; name: string; rect: Region; covered: readonly Region[] }>
  | Readonly<{ kind: 'own' }>
  | Readonly<{ kind: 'none' }>

/** What the layer over one screen draws, in that screen's own points. */
export type LayerView = Readonly<{
  app: string
  pick: Readonly<{ why: string; at: At | null; hover: HoverView | null }> | null
  marks: readonly Readonly<{
    lend: string
    rect: Region
    covered: readonly Region[]
    look: 'watching' | 'paused'
    /** Where the page pointed inside this window, in this layer's pixels, and what it called it. */
    point: Readonly<{ x: number; y: number; words: string }> | null
  }>[]
}>

const touches = (one: Region, other: Region): boolean =>
  one.x < other.x + other.width &&
  other.x < one.x + one.width &&
  one.y < other.y + other.height &&
  other.y < one.y + one.height

const within = (rect: Region, screen: Region): Region => ({
  x: rect.x - screen.x,
  y: rect.y - screen.y,
  width: rect.width,
  height: rect.height,
})

/** A window as the person reads it: its application, and its title when that says more. */
export const nameOf = ({ app, title }: ScreenWindow): string =>
  title === '' || title === app ? app : `${app} · ${title}`

function hoverIn(hover: Hover | null, screen: Region): HoverView | null {
  if (hover === null || hover.kind !== 'window') return hover
  if (!touches(hover.window.bounds, screen)) return null
  return {
    kind: 'window',
    name: nameOf(hover.window),
    rect: within(hover.window.bounds, screen),
    covered: hover.covering.map(each => within(each, screen)),
  }
}

export function layerView(whole: Whole, screen: Region): LayerView {
  const { pick } = whole
  return {
    app: whole.app,
    pick:
      pick === null
        ? null
        : {
            why: pick.why,
            at:
              pick.at !== null && contains(screen, pick.at)
                ? { x: pick.at.x - screen.x, y: pick.at.y - screen.y }
                : null,
            hover: hoverIn(pick.hover, screen),
          },
    marks: whole.marks.flatMap(({ lend, bounds, covering, look, point }) => {
      if (bounds === undefined || !touches(bounds, screen)) return []
      const rect = within(bounds, screen)
      return [
        {
          lend,
          rect,
          covered: covering.map(each => within(each, screen)),
          look,
          // The place is a fraction of the window, so it rides along when the window moves or is resized.
          point:
            point === undefined
              ? null
              : {
                  x: rect.x + point.x * rect.width,
                  y: rect.y + point.y * rect.height,
                  words: point.words,
                },
        },
      ]
    }),
  }
}
