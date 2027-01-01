import type { ScreenWindow, WindowBackend } from '@omne-harness/screen'
import { coveringOf, lookable } from './window-at.ts'
import {
  EMPTY,
  stepped,
  type Answer,
  type Effect,
  type ObserveEvent,
  type Registry,
  type Spot,
} from './observe-lend.ts'
import type { Point, Rect } from './device-figure.ts'

export const DEVICE_OBSERVE = '/device/observe'
export const POINTER_EVERY_MS = 100
export const TRACK_EVERY_MS = 500

export type Target = Readonly<{ id: string; app: string; title: string }>

export type Look = 'watching' | 'paused'
export type PersonAct = 'pause' | 'resume' | 'take-back'
export type LendView = Readonly<{ lend: string; app: string; title: string; look: Look }>

export type Mark = Readonly<{
  up(): Promise<void>
  look(look: Look): void
  follow(bounds: Rect, covering: readonly Rect[]): void
  point(at: Spot, words: string): void
  down(): void
}>

export type ObserveDeps = Readonly<{
  permission: () => 'granted' | 'denied'
  windows: () => Promise<WindowBackend | undefined>
  /** What it gives back ends the pick: the lend is over, or the mark of what was chosen is up. */
  pick: (why: string, chosen: (target: Target | undefined, more: boolean) => void) => () => void
  mark: (target: Target, bounds: Rect, covering: readonly Rect[]) => Mark
  cursor: () => Point
  token: () => string
  ownPid: number
  now: () => number
  every: (ms: number, tick: () => void) => () => void
}>

export type DeviceObserve = Readonly<{
  route(request: Request): Promise<Response> | undefined
  pageGone(): void
  lends(): readonly LendView[]
  person(lend: string, act: PersonAct): void
  changed(listener: () => void): () => void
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
  target: Target | undefined
  more: boolean
  settling: ((answer: Response) => void)[]
  bounds: Rect | undefined
  covering: readonly Rect[]
  mark: Mark | undefined
  endPick: (() => void) | undefined
  samples: Sample[]
  ready: Taken | undefined
  waiting: ((answer: Response) => void) | undefined
}

type Hub = {
  readonly deps: ObserveDeps
  registry: Registry
  lends: Map<string, Lend>
  tokens: Set<string>
  owners: Map<string, string>
  numbered: number
  polling: (() => void) | undefined
  tracking: (() => void) | undefined
  looking: boolean
  shown: string
  listeners: Set<() => void>
  loading: Promise<WindowBackend | undefined> | undefined
}

const POINT_WORDS = 40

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
  target: Target | undefined,
  windows: WindowBackend | undefined,
  ownPid: number,
): Promise<Readonly<{ window: ScreenWindow; covering: readonly Rect[] }> | 'gone'> {
  if (target === undefined || windows === undefined) return 'gone'
  let listed: readonly ScreenWindow[]
  try {
    listed = await windows.list()
  } catch {
    return 'gone'
  }
  const found = listed.find(each => each.id === target.id && each.pid !== ownPid && lookable(each))
  if (found === undefined) return 'gone'
  return { window: found, covering: coveringOf(listed, found) }
}

const backendOf = (hub: Hub): Promise<WindowBackend | undefined> =>
  (hub.loading ??= hub.deps.windows().catch(() => undefined))

const watchingIn = (hub: Hub): Lend[] =>
  [...hub.lends.values()].filter(lend => hub.registry.get(lend.id)?.kind === 'watching')

const lookOf = (hub: Hub, lend: Lend): Look | undefined => {
  const state = hub.registry.get(lend.id)
  if (state?.kind !== 'watching' && state?.kind !== 'paused') return undefined
  return state.kind === 'watching' ? 'watching' : 'paused'
}

function viewsOf(hub: Hub): LendView[] {
  return [...hub.lends.values()].flatMap(lend => {
    const look = lookOf(hub, lend)
    if (look === undefined || lend.target === undefined) return []
    return [{ lend: lend.id, app: lend.target.app, title: lend.target.title, look }]
  })
}

function take(hub: Hub, event: ObserveEvent): Answer {
  const step = stepped(hub.registry, event)
  hub.registry = step.registry
  for (const effect of step.effects) void runEffect(hub, effect)
  settle(hub)
  return step.answer
}

function pickedOf(hub: Hub, id: string): Response | undefined {
  const state = hub.registry.get(id)
  if (state === undefined) return json(200, { kind: 'no-such-lend' })
  if (state.kind === 'choosing') return undefined
  if (state.kind === 'ended') return json(200, { kind: 'ended', why: state.why })
  const lend = hub.lends.get(id)
  const { app = '', title = '' } = lend?.target ?? {}
  return json(200, { kind: state.kind, app, title, more: lend?.more ?? false })
}

function tellSettled(hub: Hub, lend: Lend): void {
  if (lend.settling.length === 0) return
  const answer = pickedOf(hub, lend.id)
  if (answer === undefined) return
  for (const each of lend.settling.splice(0)) each(answer.clone())
}

function pickOver(lend: Lend): void {
  lend.endPick?.()
  lend.endPick = undefined
}

function drop(hub: Hub, lend: Lend, why: string): void {
  pickOver(lend)
  lend.mark?.down()
  lend.mark = undefined
  lend.waiting?.(json(200, { kind: 'ended', why }))
  lend.waiting = undefined
  lend.ready = undefined
  hub.lends.delete(lend.id)
}

function timers(hub: Hub): void {
  if (watchingIn(hub).length === 0) {
    hub.polling?.()
    hub.polling = undefined
  } else hub.polling ??= hub.deps.every(POINTER_EVERY_MS, () => sample(hub))
  if (viewsOf(hub).length === 0) {
    hub.tracking?.()
    hub.tracking = undefined
  } else hub.tracking ??= hub.deps.every(TRACK_EVERY_MS, () => void track(hub))
}

/** A page waiting for a frame is not left waiting through a pause: the shot under way will not be given. */
function tellPaused(lend: Lend): void {
  lend.waiting?.(json(200, { kind: 'paused' }))
  lend.waiting = undefined
  lend.ready = undefined
}

function settle(hub: Hub): void {
  for (const lend of hub.lends.values()) {
    tellSettled(hub, lend)
    const state = hub.registry.get(lend.id)
    if (state?.kind === 'ended') drop(hub, lend, state.why)
    else if (state?.kind === 'paused') tellPaused(lend)
  }
  timers(hub)
  for (const lend of hub.lends.values()) {
    const look = lookOf(hub, lend)
    if (look !== undefined) lend.mark?.look(look)
  }
  const shown = JSON.stringify(viewsOf(hub))
  if (shown === hub.shown) return
  hub.shown = shown
  for (const listener of hub.listeners) listener()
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

function placed(lend: Lend, window: ScreenWindow, covering: readonly Rect[]): void {
  lend.bounds = window.bounds
  lend.covering = covering
  lend.mark?.follow(window.bounds, covering)
}

/** Each marked lend looks where its window is now, watched or paused: no frame has to be asked for the mark to follow. */
async function track(hub: Hub): Promise<void> {
  if (hub.looking) return
  hub.looking = true
  try {
    const windows = await backendOf(hub)
    for (const lend of hub.lends.values()) {
      if (lend.mark === undefined || lookOf(hub, lend) === undefined) continue
      const now = await targetNow(lend.target, windows, hub.deps.ownPid)
      if (hub.lends.get(lend.id) !== lend) continue
      if (now === 'gone') take(hub, { kind: 'target-gone', lend: lend.id })
      else placed(lend, now.window, now.covering)
    }
  } finally {
    hub.looking = false
  }
}

/** A shot of an older generation is dropped when it is back; the page still waiting then gets one of its own. */
async function shoot(hub: Hub, id: string, generation: number): Promise<void> {
  await shot(hub, id, generation)
  if (hub.lends.get(id)?.waiting !== undefined) take(hub, { kind: 'page-wants-frame', lend: id })
}

async function shot(hub: Hub, id: string, generation: number): Promise<void> {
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
  placed(lend, now.window, now.covering)
  let taken
  try {
    taken = await windows.capture(now.window.id)
  } catch {
    take(hub, { kind: 'shot-failed', lend: id, generation, why: 'the-shot-failed' })
    return
  }
  if (taken === 'not-found') {
    take(hub, { kind: 'target-gone', lend: id })
    return
  }
  if (taken === 'not-authorized') {
    take(hub, { kind: 'permission-gone' })
    return
  }
  if (hub.lends.get(id) !== lend) return
  lend.ready = { ...taken, takenAt: hub.deps.now(), covering: now.covering }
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
  const now = await targetNow(lend.target, await backendOf(hub), hub.deps.ownPid)
  if (hub.lends.get(lend.id) !== lend) return
  if (now === 'gone' || lend.target === undefined) {
    take(hub, { kind: 'target-gone', lend: lend.id })
    return
  }
  lend.bounds = now.window.bounds
  lend.covering = now.covering
  const mark = hub.deps.mark(lend.target, now.window.bounds, now.covering)
  lend.mark = mark
  pickOver(lend)
  await mark.up()
  if (hub.lends.get(lend.id) !== lend) {
    mark.down()
    lend.mark = undefined
    return
  }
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
  if (effect.kind === 'point') return lend.mark?.point(effect.at, effect.words)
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
  target: undefined,
  more: false,
  settling: [],
  bounds: undefined,
  covering: [],
  mark: undefined,
  endPick: undefined,
  samples: [],
  ready: undefined,
  waiting: undefined,
})

const fraction = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : undefined

async function point(hub: Hub, lend: string, request: Request): Promise<Response> {
  const body = await bodyOf(request)
  const [x, y] = [fraction(body['x']), fraction(body['y'])]
  const words = String(body['words'] ?? '').slice(0, POINT_WORDS)
  if (x === undefined || y === undefined)
    return json(200, { kind: 'cannot', why: 'the-place-is-not-in-the-target' })
  return json(200, take(hub, { kind: 'page-points', lend, at: { x, y }, words }))
}

async function watch(hub: Hub, as: string, request: Request): Promise<Response> {
  const why = String((await bodyOf(request))['why'] ?? '')
  const id = `lend-${String((hub.numbered += 1))}`
  const permitted = hub.deps.permission() === 'granted'
  const answer = take(hub, { kind: 'page-asks', lend: id, permitted })
  if (answer.kind !== 'choosing') return json(200, answer)
  hub.owners.set(id, as)
  const lend = lendOf(id)
  hub.lends.set(id, lend)
  lend.endPick = hub.deps.pick(why, (target, more) => {
    if (target === undefined) {
      take(hub, { kind: 'person-cancels', lend: id })
      return
    }
    lend.target = target
    lend.more = more
    take(hub, { kind: 'person-picks', lend: id, target: 'there' })
  })
  return json(200, { lend: id })
}

function settled(hub: Hub, id: string): Promise<Response> {
  const now = pickedOf(hub, id)
  const lend = hub.lends.get(id)
  if (now !== undefined || lend === undefined)
    return Promise.resolve(now ?? json(200, { kind: 'no-such-lend' }))
  return new Promise<Response>(answer => lend.settling.push(answer))
}

/** The waiting answer is in place before the event is taken: an effect may answer within that same step. */
function frame(hub: Hub, id: string): Promise<Response> {
  const lend = hub.lends.get(id)
  const first = lend?.waiting
  if (lend !== undefined && first !== undefined)
    return new Promise<Response>(settled => {
      lend.waiting = answer => {
        first(answer.clone())
        settled(answer)
      }
    })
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

const PERSON_EVENTS = {
  pause: 'person-pauses',
  resume: 'person-resumes',
  'take-back': 'person-takes-back',
} as const

const theirs = (hub: Hub, as: string, lend: string): boolean =>
  hub.owners.get(lend) === as && as !== ''

function route(hub: Hub, request: Request): Promise<Response> | undefined {
  const url = new URL(request.url)
  if (!url.pathname.startsWith(`${DEVICE_OBSERVE}/`)) return undefined
  const what = url.pathname.slice(DEVICE_OBSERVE.length + 1)
  const id = url.searchParams.get('lend') ?? ''
  const as = url.searchParams.get('as') ?? ''
  if (what === 'now') return Promise.resolve(json(200, { now: hub.deps.now() }))
  if (what === 'token' && request.method === 'POST') {
    const token = hub.deps.token()
    hub.tokens.add(token)
    return Promise.resolve(json(200, { token }))
  }
  if (what === 'watch' && request.method === 'POST') {
    if (!hub.tokens.has(as)) return Promise.resolve(json(200, { kind: 'no-such-lend' }))
    return watch(hub, as, request)
  }
  if (id !== '' && !theirs(hub, as, id)) return Promise.resolve(json(200, { kind: 'no-such-lend' }))
  if (what === 'point' && request.method === 'POST') return point(hub, id, request)
  if (what === 'frame') return frame(hub, id)
  if (what === 'settled') return settled(hub, id)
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
    tokens: new Set(),
    owners: new Map(),
    numbered: 0,
    polling: undefined,
    tracking: undefined,
    looking: false,
    shown: '[]',
    listeners: new Set(),
    loading: undefined,
  }
  return {
    route: request => route(hub, request),
    pageGone() {
      take(hub, { kind: 'page-gone' })
      hub.lends = new Map()
      hub.registry = EMPTY
      hub.tokens = new Set()
      hub.owners = new Map()
    },
    lends: () => viewsOf(hub),
    person: (lend, act) => void take(hub, { kind: PERSON_EVENTS[act], lend }),
    changed(listener) {
      hub.listeners.add(listener)
      return () => void hub.listeners.delete(listener)
    },
  }
}
