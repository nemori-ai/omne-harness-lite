import { randomUUID } from 'node:crypto'
import { app, BrowserWindow, globalShortcut, screen, systemPreferences } from 'electron'
import { windowBackendFor, type ScreenWindow, type WindowBackend } from '@omne-harness/screen'
import { APP_URL } from './app-url.ts'
import type { Rect } from './device-figure.ts'
import {
  deviceObserve,
  type DeviceObserve,
  type Look,
  type Mark,
  type ObserveDeps,
  type Target,
} from './device-observe.ts'
import {
  hoverAt,
  layerView,
  LINGER_MS,
  pickStepped,
  SHUT,
  type Hover,
  type PickEffect,
  type PickEvent,
  type PickState,
  type Whole,
} from './observe-pick.ts'
import { loadWindowLibrary } from './screen-host.ts'
import { harden, windowOptions } from './window.ts'

const OBSERVE_PAGE = `${APP_URL}observe.html`
export const OBSERVE_HOST = '/device/observe/host'
const ESCAPE = 'Escape'
/** How long a place the agent pointed at stays drawn: long enough to look at, short enough not to sit there. */
const POINT_MS = 6000

type Layer = {
  readonly ticket: string
  readonly window: BrowserWindow
  readonly screen: Rect
  sent: string
}
type Asked = Readonly<{
  why: string
  chosen: (target: Target | undefined, more: boolean) => void
}>
type Drawn = {
  bounds: Rect | undefined
  seen: Rect
  covering: readonly Rect[]
  look: Look
  up: (() => void) | undefined
  /** Where the page pointed in this window, and what it called it; it fades on its own. */
  point: Readonly<{ x: number; y: number; words: string }> | undefined
  fade: ReturnType<typeof setTimeout> | undefined
}

type Host = {
  readonly windows: () => Promise<WindowBackend | undefined>
  readonly ownPid: number
  layers: Layer[]
  pick: PickState
  readonly asked: Map<string, Asked>
  readonly marks: Map<string, Drawn>
  at: Readonly<{ x: number; y: number }> | null
  hover: Hover | null
  linger: ReturnType<typeof setTimeout> | undefined
  numbered: number
}

export type ObserveHost = Readonly<{
  deps: Pick<ObserveDeps, 'pick' | 'mark'>
  route(request: Request): Promise<Response> | undefined
  close(): void
}>

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })

const same = (one: Rect, other: Rect): boolean =>
  one.x === other.x && one.y === other.y && one.width === other.width && one.height === other.height

const picking = (host: Host): boolean => host.pick.kind !== 'shut'

async function listed(host: Host): Promise<readonly ScreenWindow[]> {
  const backend = await host.windows().catch(() => undefined)
  return backend === undefined ? [] : backend.list().catch(() => [])
}

function whyNow(host: Host): string {
  const first = host.pick.kind === 'picking' ? host.pick.waiting[0] : undefined
  return first === undefined ? '' : (host.asked.get(first)?.why ?? '')
}

function wholeOf(host: Host): Whole {
  return {
    app: app.name,
    pick: picking(host) ? { why: whyNow(host), at: host.at, hover: host.hover } : null,
    marks: [...host.marks].map(([lend, { bounds, covering, look, point }]) => ({
      lend,
      bounds,
      covering,
      look,
      ...(point === undefined ? {} : { point }),
    })),
  }
}

/** One transparent window over a whole screen: clicks pass through it unless the person is picking. */
function layerOver(bounds: Rect): Layer {
  const ticket = randomUUID()
  const window = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    roundedCorners: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    enableLargerThanScreen: true,
    webPreferences: { ...windowOptions(undefined).webPreferences },
  })
  window.setAlwaysOnTop(true, 'screen-saver')
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  window.setIgnoreMouseEvents(true)
  harden(window.webContents)
  window.once('ready-to-show', () => window.showInactive())
  const url = new URL(OBSERVE_PAGE)
  url.searchParams.set('ticket', ticket)
  void window.loadURL(url.href).catch(() => {})
  return { ticket, window, screen: bounds, sent: '' }
}

function shown(host: Host, again = false): void {
  const whole = wholeOf(host)
  for (const layer of host.layers) {
    if (layer.window.isDestroyed()) continue
    const view = JSON.stringify(layerView(whole, layer.screen))
    if (view === layer.sent && !again) continue
    layer.sent = view
    void layer.window.webContents.executeJavaScript(`window.omneObserve?.(${view})`).catch(() => {})
  }
}

function dropLayers(host: Host): void {
  for (const layer of host.layers) if (!layer.window.isDestroyed()) layer.window.destroy()
  host.layers = []
}

/** The layers live while there is anything to draw, and take the pointer only while the person picks. */
function arrange(host: Host): void {
  const wanted = picking(host) || host.marks.size > 0
  if (!wanted) dropLayers(host)
  else if (host.layers.length === 0)
    host.layers = screen.getAllDisplays().map(display => layerOver(display.bounds))
  for (const layer of host.layers)
    if (!layer.window.isDestroyed()) layer.window.setIgnoreMouseEvents(!picking(host))
  if (picking(host) && !globalShortcut.isRegistered(ESCAPE))
    globalShortcut.register(ESCAPE, () => step(host, { kind: 'escaped' }))
  if (!picking(host) && globalShortcut.isRegistered(ESCAPE)) globalShortcut.unregister(ESCAPE)
  shown(host)
}

function run(host: Host, effect: PickEffect): void {
  if (effect.kind === 'linger') {
    host.linger = setTimeout(() => step(host, { kind: 'linger-over' }), LINGER_MS)
    return
  }
  if (effect.kind !== 'chosen' && effect.kind !== 'not-chosen') return
  const asked = host.asked.get(effect.lend)
  host.asked.delete(effect.lend)
  if (effect.kind === 'not-chosen') asked?.chosen(undefined, false)
  else {
    const { id, app: name, title } = effect.window
    asked?.chosen({ id, app: name, title }, effect.more)
  }
}

function step(host: Host, event: PickEvent): void {
  const stepped = pickStepped(host.pick, event)
  host.pick = stepped.state
  if (stepped.state.kind !== 'lingering') {
    clearTimeout(host.linger)
    host.linger = undefined
  }
  if (!picking(host)) {
    host.at = null
    host.hover = null
  }
  for (const effect of stepped.effects) run(host, effect)
  arrange(host)
}

function markOf(host: Host, lend: string, bounds: Rect, covering: readonly Rect[]): Mark {
  let settle = () => {}
  const up = new Promise<void>(done => (settle = done))
  const drawn: Drawn = {
    bounds,
    seen: bounds,
    covering,
    look: 'watching',
    up: settle,
    point: undefined,
    fade: undefined,
  }
  host.marks.set(lend, drawn)
  arrange(host)
  return {
    up: () => up,
    look(look) {
      if (drawn.look === look) return
      drawn.look = look
      shown(host)
    },
    /** A window on the move wears no mark: the mark is written again where the window came to rest. */
    follow(next, covered) {
      const rested = same(next, drawn.seen)
      drawn.seen = next
      drawn.covering = covered
      drawn.bounds = rested ? next : undefined
      shown(host)
    },
    /** The agent points at a place in the window. One at a time: a second one replaces the first. */
    point(at, words) {
      clearTimeout(drawn.fade)
      drawn.point = { x: at.x, y: at.y, words }
      drawn.fade = setTimeout(() => {
        drawn.point = undefined
        drawn.fade = undefined
        shown(host)
      }, POINT_MS)
      shown(host)
    },
    down() {
      clearTimeout(drawn.fade)
      if (host.marks.get(lend) === drawn) host.marks.delete(lend)
      arrange(host)
    },
  }
}

type Told = Readonly<{ x?: unknown; y?: unknown; more?: unknown; lend?: unknown }>

async function pointed(host: Host, layer: Layer, told: Told, click: boolean): Promise<Response> {
  if (!picking(host)) return json(200, { kind: 'not-picking' })
  const at = { x: layer.screen.x + Number(told.x), y: layer.screen.y + Number(told.y) }
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return json(400, { kind: 'no-point' })
  const hover = hoverAt(await listed(host), at, host.ownPid)
  if (!picking(host)) return json(200, { kind: 'not-picking' })
  host.at = at
  host.hover = hover
  if (click) step(host, { kind: 'clicked', hover, more: told.more === true })
  else shown(host)
  return json(200, { kind: hover.kind })
}

function routed(host: Host, request: Request): Promise<Response> | undefined {
  const url = new URL(request.url)
  if (!url.pathname.startsWith(`${OBSERVE_HOST}/`)) return undefined
  const layer = host.layers.find(each => each.ticket === url.searchParams.get('ticket'))
  if (layer === undefined || request.method !== 'POST')
    return Promise.resolve(json(404, { kind: 'no-such-way' }))
  const what = url.pathname.slice(OBSERVE_HOST.length + 1)
  if (what === 'ready') {
    shown(host, true)
    return Promise.resolve(json(200, { kind: 'shown' }))
  }
  if (what === 'escape') {
    step(host, { kind: 'escaped' })
    return Promise.resolve(json(200, { kind: 'done' }))
  }
  return request
    .json()
    .catch(() => ({}))
    .then((told: Told) => {
      if (what === 'point' || what === 'click') return pointed(host, layer, told, what === 'click')
      if (what !== 'drawn') return json(404, { kind: 'no-such-way' })
      const drawn = host.marks.get(String(told.lend))
      drawn?.up?.()
      if (drawn !== undefined) drawn.up = undefined
      return json(200, { kind: 'noted' })
    })
}

/** Builds the host's own picking layer and marks, and the route only those pages may call. */
export function observeHost(
  windows: () => Promise<WindowBackend | undefined>,
  ownPid: number,
): ObserveHost {
  const host: Host = {
    windows,
    ownPid,
    layers: [],
    pick: SHUT,
    asked: new Map(),
    marks: new Map(),
    at: null,
    hover: null,
    linger: undefined,
    numbered: 0,
  }
  const screensChanged = () => {
    dropLayers(host)
    arrange(host)
  }
  for (const event of ['display-added', 'display-removed', 'display-metrics-changed'] as const)
    screen.on(event as 'display-added', screensChanged)
  return {
    deps: {
      pick(why, chosen) {
        const lend = `pick-${String((host.numbered += 1))}`
        host.asked.set(lend, { why, chosen })
        step(host, { kind: 'asked', lend })
        return () => {
          if (!host.asked.delete(lend)) return
          step(host, { kind: 'lend-ended', lend })
        }
      },
      mark: (_target, bounds, covering) =>
        markOf(host, `mark-${String((host.numbered += 1))}`, bounds, covering),
    },
    route: request => routed(host, request),
    close() {
      step(host, { kind: 'escaped' })
      host.marks.clear()
      arrange(host)
    },
  }
}

/** The observation port of this machine: the device under it, and the route the host's own pages call. */
export function observeParts(
  packaged: boolean,
  ownPid: number,
): Readonly<{ observe: DeviceObserve; route: ObserveHost['route'] }> {
  const windows = () =>
    windowBackendFor(process.platform, { load: () => loadWindowLibrary(packaged) })
  const host = observeHost(windows, ownPid)
  const observe = deviceObserve({
    permission: () => systemPreferences.getMediaAccessStatus('screen') as 'granted' | 'denied',
    windows,
    ...host.deps,
    cursor: () => screen.getCursorScreenPoint(),
    ownPid,
    now: () =>
      /* wall-clock: clock-source -- this process's monotonic clock, the one every frame is stamped with and the page reads to align its own */ performance.now(),
    every: (ms, tick) => {
      const timer = setInterval(tick, ms)
      return () => clearInterval(timer)
    },
  })
  return { observe, route: host.route }
}
