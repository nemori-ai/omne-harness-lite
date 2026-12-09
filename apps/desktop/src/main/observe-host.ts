import { randomUUID } from 'node:crypto'
import { BrowserWindow, screen, systemPreferences } from 'electron'
import { windowBackendFor, type ScreenWindow, type WindowBackend } from '@omne-harness/screen'
import { APP_URL } from './app-url.ts'
import type { Rect } from './device-figure.ts'
import {
  deviceObserve,
  type DeviceObserve,
  type Mark,
  type MarkActs,
  type ObserveDeps,
  type Target,
} from './device-observe.ts'
import { loadWindowLibrary } from './screen-host.ts'
import { lookable } from './window-at.ts'
import { harden, windowOptions } from './window.ts'

const OBSERVE_PAGE = `${APP_URL}observe.html`
/** How far outside the target the mark is drawn, in logical points. */
const MARK_OUTSET = 4
const KEYS_HEIGHT = 36
const KEYS_WIDTH = 260

export const OBSERVE_HOST = '/device/observe/host'

type Pane = Readonly<{ window: BrowserWindow; ready: Promise<void> }>

function pane(url: URL, bounds: Rect, clickThrough: boolean): Pane {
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
    focusable: !clickThrough,
    webPreferences: { ...windowOptions(undefined).webPreferences },
  })
  window.setAlwaysOnTop(true, 'screen-saver')
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  if (clickThrough) window.setIgnoreMouseEvents(true)
  harden(window.webContents)
  const ready = new Promise<void>(shown => {
    window.once('ready-to-show', () => {
      window.showInactive()
      shown()
    })
    window.webContents.once('render-process-gone', () => shown())
  })
  void window.loadURL(url.href).catch(() => {})
  return { window, ready }
}

const page = (mode: string, ticket: string): URL => {
  const url = new URL(OBSERVE_PAGE)
  url.searchParams.set('mode', mode)
  url.searchParams.set('ticket', ticket)
  return url
}

const outset = (bounds: Rect): Rect => ({
  x: Math.round(bounds.x - MARK_OUTSET),
  y: Math.round(bounds.y - MARK_OUTSET),
  width: Math.round(bounds.width + MARK_OUTSET * 2),
  height: Math.round(bounds.height + MARK_OUTSET * 2),
})

/** The bar of the person's three ways out: under the target, or over it when there is no room below. */
function keysAt(bounds: Rect): Rect {
  const display = screen.getDisplayNearestPoint({
    x: Math.round(bounds.x + bounds.width / 2),
    y: Math.round(bounds.y + bounds.height / 2),
  })
  const below = bounds.y + bounds.height + MARK_OUTSET
  const room = below + KEYS_HEIGHT <= display.bounds.y + display.bounds.height
  return {
    x: Math.round(bounds.x + bounds.width / 2 - KEYS_WIDTH / 2),
    y: Math.round(room ? below : bounds.y - MARK_OUTSET - KEYS_HEIGHT),
    width: KEYS_WIDTH,
    height: KEYS_HEIGHT,
  }
}

export type ObserveHost = Readonly<{
  deps: Pick<ObserveDeps, 'pick' | 'mark'>
  route(request: Request): Promise<Response> | undefined
  close(): void
}>

type Picking = Readonly<{
  chosen: (target: Target | undefined) => void
  window: BrowserWindow
}>

type Keys = Readonly<{ acts: MarkActs }>

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })

/** Builds the host's own picker and mark windows, and the route only those pages may call. */
export function observeHost(
  windows: () => Promise<WindowBackend | undefined>,
  ownPid: number,
): ObserveHost {
  const picking = new Map<string, Picking>()
  const keys = new Map<string, Keys>()

  async function listed(): Promise<readonly ScreenWindow[]> {
    const backend = await windows().catch(() => undefined)
    if (backend === undefined) return []
    const all = await backend.list().catch(() => [])
    return all.filter(each => lookable(each) && each.pid !== ownPid)
  }

  function shut(ticket: string, target: Target | undefined): void {
    const open = picking.get(ticket)
    if (open === undefined) return
    picking.delete(ticket)
    if (!open.window.isDestroyed()) open.window.destroy()
    open.chosen(target)
  }

  return {
    deps: {
      pick(why, chosen) {
        const ticket = randomUUID()
        const url = page('pick', ticket)
        url.searchParams.set('why', why)
        const at = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
        const window = new BrowserWindow({
          width: 520,
          height: 420,
          x: Math.round(at.x + at.width / 2 - 260),
          y: Math.round(at.y + at.height / 2 - 210),
          show: false,
          title: '让它看哪里',
          resizable: false,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
          webPreferences: { ...windowOptions(undefined).webPreferences },
        })
        harden(window.webContents)
        window.once('ready-to-show', () => window.show())
        window.once('closed', () => shut(ticket, undefined))
        void window.loadURL(url.href).catch(() => {})
        picking.set(ticket, { chosen, window })
        return () => shut(ticket, undefined)
      },
      mark(_target, bounds, acts) {
        const ticket = randomUUID()
        keys.set(ticket, { acts })
        const frame = pane(page('mark', ticket), outset(bounds), true)
        const bar = pane(page('keys', ticket), keysAt(bounds), false)
        const tell = (what: string) => {
          for (const each of [frame, bar])
            if (!each.window.isDestroyed())
              void each.window.webContents
                .executeJavaScript(`window.omneObserve?.(${JSON.stringify(what)})`)
                .catch(() => {})
        }
        const mark: Mark = {
          up: async () => void (await Promise.all([frame.ready, bar.ready])),
          look: look => tell(look),
          follow: next => {
            if (!frame.window.isDestroyed()) frame.window.setBounds(outset(next))
            if (!bar.window.isDestroyed()) bar.window.setBounds(keysAt(next))
          },
          down: () => {
            keys.delete(ticket)
            for (const each of [frame, bar]) if (!each.window.isDestroyed()) each.window.destroy()
          },
        }
        return mark
      },
    },
    route(request) {
      const url = new URL(request.url)
      if (!url.pathname.startsWith(`${OBSERVE_HOST}/`)) return undefined
      const ticket = url.searchParams.get('ticket') ?? ''
      const what = url.pathname.slice(OBSERVE_HOST.length + 1)
      if (what === 'targets' && picking.has(ticket))
        return listed().then(found =>
          json(200, {
            windows: found.map(({ id, app, title, bounds }) => ({ id, app, title, bounds })),
          }),
        )
      if (what === 'choose' && request.method === 'POST' && picking.has(ticket))
        return request
          .json()
          .then(body => {
            const choice = body as Readonly<{ id?: string; app?: string; title?: string }>
            shut(
              ticket,
              typeof choice.id === 'string'
                ? {
                    kind: 'window',
                    id: choice.id,
                    app: String(choice.app ?? ''),
                    title: String(choice.title ?? ''),
                  }
                : { kind: 'front' },
            )
            return json(200, { kind: 'picked' })
          })
          .catch(() => json(400, { kind: 'not-a-choice' }))
      if (what === 'cancel' && request.method === 'POST') {
        shut(ticket, undefined)
        return Promise.resolve(json(200, { kind: 'cancelled' }))
      }
      const acts = keys.get(ticket)?.acts
      if (acts !== undefined && request.method === 'POST') {
        if (what === 'pause') acts.pause()
        else if (what === 'resume') acts.resume()
        else if (what === 'take-back') acts.takeBack()
        else return Promise.resolve(json(404, { kind: 'no-such-way' }))
        return Promise.resolve(json(200, { kind: 'done' }))
      }
      return Promise.resolve(json(404, { kind: 'no-such-way' }))
    },
    close() {
      for (const ticket of Array.from(picking.keys())) shut(ticket, undefined)
      keys.clear()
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
