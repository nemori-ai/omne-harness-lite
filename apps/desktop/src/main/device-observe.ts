import type { ScreenWindow, WindowBackend } from '@omne-harness/screen'
import { coveringOf, lookable } from './window-at.ts'
import {
  EMPTY,
  stepped,
  type Answer,
  type Effect,
  type ObserveEvent,
  type Registry,
} from './observe-lend.ts'
import type { Point, Rect } from './device-figure.ts'

export const DEVICE_OBSERVE = '/device/observe'
export const POINTER_EVERY_MS = 100

export type Target =
  | Readonly<{ kind: 'window'; id: string; app: string; title: string }>
  | Readonly<{ kind: 'screen'; id: string }>
  | Readonly<{ kind: 'front' }>

/** Where the person's three ways out go: the mark window calls them. */
export type MarkActs = Readonly<{ pause(): void; resume(): void; takeBack(): void }>

export type Mark = Readonly<{
  up(): Promise<void>
  look(look: 'watching' | 'paused'): void
  follow(bounds: Rect): void
  down(): void
}>

export type ObserveDeps = Readonly<{
  permission: () => 'granted' | 'denied'
  windows: () => Promise<WindowBackend | undefined>
  pick: (why: string, chosen: (target: Target | undefined) => void) => () => void
  mark: (target: Target, bounds: Rect, acts: MarkActs) => Mark
  cursor: () => Point
  ownPid: number
  now: () => number
  every: (ms: number, tick: () => void) => () => void
}>

export type DeviceObserve = Readonly<{
  route(request: Request): Promise<Response> | undefined
  pageGone(): void
}>

export type Sample =
  | Readonly<{ at: number; x: number; y: number }>
  | Readonly<{ at: number; outside: true }>

type Taken = Readonly<{
  png: Uint8Array
  width: number
  height: number
  scale: number
  bounds: Rect
  takenAt: number
  covering: readonly Rect[]
}>

type Lend = {
  readonly id: string
  target: Target
  bounds: Rect | undefined
  covering: readonly Rect[]
  mark: Mark | undefined
  cancelPick: (() => void) | undefined
  samples: Sample[]
  ready: Taken | undefined
  waiting: ((answer: Response) => void) | undefined
}

type Hub = {
  readonly deps: ObserveDeps
  registry: Registry
  lends: Map<string, Lend>
  numbered: number
  polling: (() => void) | undefined
  loading: Promise<WindowBackend | undefined> | undefined
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })

const fields = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined

async function bodyOf(request: Request): Promise<Readonly<Record<string, unknown>>> {
  try {
    return fields(JSON.parse(await request.text())) ?? {}
  } catch {
    return {}
  }
}

const insideOf = (bounds: Rect, at: Point): boolean =>
  at.x >= bounds.x &&
  at.y >= bounds.y &&
  at.x < bounds.x + bounds.width &&
  at.y < bounds.y + bounds.height

/** The pointer in the target, from 0 to 1; nothing when it is outside it or over a window in front of it. */
export function pointerIn(
  bounds: Rect,
  covering: readonly Rect[],
  at: Point,
): Readonly<{ x: number; y: number }> | undefined {
  if (!insideOf(bounds, at) || bounds.width <= 0 || bounds.height <= 0) return undefined
  if (covering.some(each => insideOf(each, at))) return undefined
  return { x: (at.x - bounds.x) / bounds.width, y: (at.y - bounds.y) / bounds.height }
}

function frameOf(taken: Taken, samples: readonly Sample[]): Response {
  const { x, y, width, height } = taken.bounds
  return new Response(taken.png.slice(), {
    status: 200,
    headers: {
      'content-type': 'image/png',
      'cache-control': 'no-store',
      'x-omne-pixels': `${String(taken.width)},${String(taken.height)}`,
      'x-omne-scale': String(taken.scale),
      'x-omne-bounds': `${String(x)},${String(y)},${String(width)},${String(height)}`,
      'x-omne-taken-at': String(taken.takenAt),
      'x-omne-covering': JSON.stringify(taken.covering),
      'x-omne-pointer': JSON.stringify(samples),
    },
  })
}

async function targetNow(
  target: Target,
  windows: WindowBackend,
  ownPid: number,
): Promise<Readonly<{ window: ScreenWindow; covering: readonly Rect[] }> | 'gone'> {
  let listed: readonly ScreenWindow[]
  try {
    listed = await windows.list()
  } catch {
    return 'gone'
  }
  const mine = listed.filter(each => each.pid !== ownPid && lookable(each))
  const found = target.kind === 'front' ? mine[0] : mine.find(each => each.id === target.id)
  if (found === undefined) return 'gone'
  return { window: found, covering: coveringOf(listed, found) }
}

const backendOf = (hub: Hub): Promise<WindowBackend | undefined> =>
  (hub.loading ??= hub.deps.windows().catch(() => undefined))

const watchingIn = (hub: Hub): Lend[] =>
  [...hub.lends.values()].filter(lend => hub.registry.get(lend.id)?.kind === 'watching')

function take(hub: Hub, event: ObserveEvent): Answer {
  const step = stepped(hub.registry, event)
  hub.registry = step.registry
  for (const effect of step.effects) void runEffect(hub, effect)
  settle(hub)
  return step.answer
}

/** A lend that ended keeps nothing of the device: its mark comes down, its picker shuts, its waiter hears why. */
function settle(hub: Hub): void {
  for (const [id, lend] of hub.lends) {
    const state = hub.registry.get(id)
    if (state === undefined || state.kind !== 'ended') continue
    lend.cancelPick?.()
    lend.cancelPick = undefined
    lend.mark?.down()
    lend.mark = undefined
    lend.waiting?.(json(200, { kind: 'ended', why: state.why }))
    lend.waiting = undefined
    lend.ready = undefined
    hub.lends.delete(id)
  }
  if (watchingIn(hub).length === 0) {
    hub.polling?.()
    hub.polling = undefined
  } else hub.polling ??= hub.deps.every(POINTER_EVERY_MS, () => sample(hub))
  for (const lend of hub.lends.values()) {
    const state = hub.registry.get(lend.id)
    if (state?.kind === 'watching' || state?.kind === 'paused')
      lend.mark?.look(state.kind === 'watching' ? 'watching' : 'paused')
  }
}

function sample(hub: Hub): void {
  const at = hub.deps.cursor()
  const now = hub.deps.now()
  for (const lend of watchingIn(hub)) {
    const seen = lend.bounds === undefined ? undefined : pointerIn(lend.bounds, lend.covering, at)
    lend.samples.push(seen === undefined ? { at: now, outside: true } : { at: now, ...seen })
    if (lend.samples.length > 600) lend.samples.splice(0, lend.samples.length - 600)
  }
}

async function shoot(hub: Hub, id: string, generation: number): Promise<void> {
  const lend = hub.lends.get(id)
  if (lend === undefined) return
  if (hub.deps.permission() !== 'granted') {
    take(hub, { kind: 'permission-gone' })
    return
  }
  const windows = await backendOf(hub)
  if (windows === undefined) {
    take(hub, { kind: 'shot-failed', lend: id, generation, why: 'no-screen-backend' })
    return
  }
  const now = await targetNow(lend.target, windows, hub.deps.ownPid)
  if (now === 'gone') {
    take(hub, { kind: 'target-gone', lend: id })
    return
  }
  lend.bounds = now.window.bounds
  lend.covering = now.covering
  lend.mark?.follow(now.window.bounds)
  let shot
  try {
    shot = await windows.capture(now.window.id)
  } catch {
    take(hub, { kind: 'shot-failed', lend: id, generation, why: 'the-shot-failed' })
    return
  }
  if (shot === 'not-found') {
    take(hub, { kind: 'target-gone', lend: id })
    return
  }
  if (shot === 'not-authorized') {
    take(hub, { kind: 'permission-gone' })
    return
  }
  lend.ready = { ...shot, takenAt: hub.deps.now(), covering: now.covering }
  take(hub, { kind: 'shot-back', lend: id, generation })
}

function give(lend: Lend): void {
  const taken = lend.ready
  const waiting = lend.waiting
  lend.ready = undefined
  if (taken === undefined || waiting === undefined) return
  lend.waiting = undefined
  waiting(frameOf(taken, lend.samples.splice(0)))
}

async function markUp(hub: Hub, lend: Lend): Promise<void> {
  const windows = await backendOf(hub)
  const now =
    windows === undefined ? 'gone' : await targetNow(lend.target, windows, hub.deps.ownPid)
  if (now === 'gone') {
    take(hub, { kind: 'target-gone', lend: lend.id })
    return
  }
  lend.bounds = now.window.bounds
  lend.covering = now.covering
  lend.mark = hub.deps.mark(lend.target, now.window.bounds, {
    pause: () => void take(hub, { kind: 'person-pauses', lend: lend.id }),
    resume: () => void take(hub, { kind: 'person-resumes', lend: lend.id }),
    takeBack: () => void take(hub, { kind: 'person-takes-back', lend: lend.id }),
  })
  await lend.mark.up()
  take(hub, { kind: 'mark-drawn', lend: lend.id })
  if (lend.waiting !== undefined) take(hub, { kind: 'page-wants-frame', lend: lend.id })
}

async function runEffect(hub: Hub, effect: Effect): Promise<void> {
  const lend = hub.lends.get(effect.lend)
  if (lend === undefined) return
  if (effect.kind === 'mark') return markUp(hub, lend)
  if (effect.kind === 'unmark') {
    lend.mark?.down()
    lend.mark = undefined
    return
  }
  if (effect.kind === 'take-a-shot') return shoot(hub, effect.lend, effect.generation)
  if (effect.frame === 'shot') {
    give(lend)
    return
  }
  const waiting = lend.waiting
  lend.waiting = undefined
  lend.ready = undefined
  waiting?.(json(200, { kind: 'cannot-take-this-one', why: effect.frame.cannot }))
}

const lendOf = (id: string): Lend => ({
  id,
  target: { kind: 'front' },
  bounds: undefined,
  covering: [],
  mark: undefined,
  cancelPick: undefined,
  samples: [],
  ready: undefined,
  waiting: undefined,
})

async function watch(hub: Hub, request: Request): Promise<Response> {
  const why = String((await bodyOf(request))['why'] ?? '')
  const id = `lend-${String((hub.numbered += 1))}`
  const permitted = hub.deps.permission() === 'granted'
  const answer = take(hub, { kind: 'page-asks', lend: id, permitted })
  if (answer.kind !== 'choosing') return json(200, answer)
  const lend = lendOf(id)
  hub.lends.set(id, lend)
  lend.cancelPick = hub.deps.pick(why, target => {
    lend.cancelPick = undefined
    if (target === undefined) {
      take(hub, { kind: 'person-cancels', lend: id })
      return
    }
    lend.target = target
    take(hub, { kind: 'person-picks', lend: id, target: 'there' })
  })
  return json(200, { lend: id })
}

/** The waiting answer is in place before the event is taken: an effect may answer within that same step. */
function frame(hub: Hub, id: string): Promise<Response> {
  const lend = hub.lends.get(id)
  if (lend?.waiting !== undefined) return Promise.resolve(json(200, { kind: 'already-asking' }))
  return new Promise<Response>(settled => {
    let answered = false
    const answer = (response: Response) => {
      if (answered) return
      answered = true
      settled(response)
    }
    if (lend !== undefined) lend.waiting = answer
    const told = take(hub, { kind: 'page-wants-frame', lend: id })
    if (answered) return
    if (told.kind === 'coming' && lend !== undefined) {
      if (lend.ready !== undefined) give(lend)
      return
    }
    if (lend !== undefined) lend.waiting = undefined
    answer(json(200, told))
  })
}

const PAGE_EVENTS: Readonly<Record<string, ObserveEvent['kind']>> = {
  pause: 'page-pauses',
  resume: 'page-resumes',
  release: 'page-lets-go',
}

function route(hub: Hub, request: Request): Promise<Response> | undefined {
  const url = new URL(request.url)
  if (!url.pathname.startsWith(`${DEVICE_OBSERVE}/`)) return undefined
  const what = url.pathname.slice(DEVICE_OBSERVE.length + 1)
  const id = url.searchParams.get('lend') ?? ''
  if (what === 'now') return Promise.resolve(json(200, { now: hub.deps.now() }))
  if (what === 'watch' && request.method === 'POST') return watch(hub, request)
  if (what === 'frame') return frame(hub, id)
  const kind = PAGE_EVENTS[what]
  if (kind === undefined || request.method !== 'POST')
    return Promise.resolve(json(404, { kind: 'no-such-way' }))
  return Promise.resolve(json(200, take(hub, { kind, lend: id } as ObserveEvent)))
}

export function deviceObserve(deps: ObserveDeps): DeviceObserve {
  const hub: Hub = {
    deps,
    registry: EMPTY,
    lends: new Map(),
    numbered: 0,
    polling: undefined,
    loading: undefined,
  }
  return {
    route: request => route(hub, request),
    pageGone() {
      take(hub, { kind: 'page-gone' })
      hub.lends = new Map()
      hub.registry = EMPTY
    },
  }
}
