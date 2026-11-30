import { readFileSync } from 'node:fs'
import {
  BrowserWindow,
  screen,
  type BrowserWindowConstructorOptions,
  type Cookie,
  type Cookies,
} from 'electron'
import { LOGIN_COOKIE } from '../shared/login-cookie.ts'
import { APP_URL } from './app-url.ts'
import { nodeFs, writeDurably } from './atomic-file.ts'
import type { Logger } from './log.ts'
import { deskHost, type DeskHost, type Saved, type WidgetWindow } from './widget-host.ts'
import type { Screens, Timer } from './widget-motion.ts'
import { harden, LOAD_ABORTED, windowOptions } from './window.ts'

const RESTART_MS = 2_000
const RESTARTS = 3
const LOGIN_SETTLE_MS = 100

/** A widget window: a panel above other windows on every space, without a preload and moved only by the main process. */
export function widgetWindowOptions(): BrowserWindowConstructorOptions {
  const { webPreferences } = windowOptions(undefined)
  const { preload: _preload, ...preferences } = webPreferences ?? {}
  return {
    show: false,
    type: 'panel',
    frame: false,
    hasShadow: true,
    movable: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hiddenInMissionControl: true,
    acceptFirstMouse: true,
    webPreferences: preferences,
  }
}

function adapted(window: BrowserWindow): WidgetWindow {
  return {
    place: bounds => window.setBounds(bounds),
    show: () => window.showInactive(),
    close: () => window.destroy(),
    gone: () => window.isDestroyed(),
  }
}

const shown = (display: Electron.Display) => ({ id: display.id, workArea: display.workArea })

const electronScreens: Screens = {
  all: () => screen.getAllDisplays().map(shown),
  primary: () => shown(screen.getPrimaryDisplay()),
  nearest: point => shown(screen.getDisplayNearestPoint(point)),
  cursor: () => screen.getCursorScreenPoint(),
}

const nodeTimer: Timer = {
  now: () =>
    /* wall-clock: operation-timing -- how long the cursor rested or a lift went quiet; compared only with itself */ performance.now(),
  after: (ms, run) => {
    const timeout = setTimeout(run, ms)
    return () => clearTimeout(timeout)
  },
}

export function keptFile(path: string, log: Pick<Logger, 'warn'>) {
  return {
    read(): Saved {
      try {
        const read: unknown = JSON.parse(readFileSync(path, 'utf8'))
        return typeof read === 'object' && read !== null ? (read as Saved) : {}
      } catch {
        return {}
      }
    },
    write(saved: Saved): void {
      try {
        writeDurably(nodeFs, path, JSON.stringify(saved))
      } catch (error) {
        log.warn({ err: error }, 'desk widgets: what is kept could not be written')
      }
    },
  }
}

export type WidgetHostWindow = Readonly<{ desk: DeskHost; close(): void }>

/** Opens the hidden widget host page; a change of login starts it again, since it reads the login once. */
export function openWidgetHost(
  kept: ReturnType<typeof keptFile>,
  cookies: Cookies,
  log: Pick<Logger, 'warn'>,
): WidgetHostWindow {
  const token = crypto.randomUUID()
  const desk = deskHost({
    token,
    screens: electronScreens,
    timer: nodeTimer,
    ...kept,
  })
  let host: BrowserWindow | undefined
  let restarts = 0
  let closing = false
  const open = (): void => {
    const { webPreferences = {} } = widgetWindowOptions()
    const window = new BrowserWindow({ show: false, webPreferences })
    host = window
    const contents = window.webContents
    harden(contents)
    contents.setWindowOpenHandler(({ url, frameName }) =>
      desk.mayOpen(url, frameName)
        ? { action: 'allow', overrideBrowserWindowOptions: widgetWindowOptions() }
        : { action: 'deny' },
    )
    contents.on('did-create-window', (child, { frameName }) => {
      harden(child.webContents)
      child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      child.webContents.on('will-navigate', event => event.preventDefault())
      child.setAlwaysOnTop(true, 'floating')
      child.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      })
      desk.created(frameName, adapted(child))
    })
    const gone = (): void => {
      if (host !== window) return
      host = undefined
      desk.hostGone()
      if (!window.isDestroyed()) window.destroy()
      if (closing) return
      if ((restarts += 1) > RESTARTS) {
        log.warn({ restarts }, 'desk widgets: the host page did not start; it is not started again')
        return
      }
      setTimeout(open, RESTART_MS)
    }
    contents.on('render-process-gone', gone)
    contents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      if (isMainFrame && code !== LOAD_ABORTED) gone()
    })
    contents.on('did-finish-load', () => {
      restarts = 0
    })
    void window.loadURL(`${APP_URL}widget.html#${token}`).catch(() => {})
  }
  let settle: ReturnType<typeof setTimeout> | undefined
  const loginChanged = (_event: unknown, cookie: Cookie): void => {
    if (cookie.name !== LOGIN_COOKIE || closing) return
    clearTimeout(settle)
    settle = setTimeout(() => {
      if (host === undefined || host.isDestroyed()) return
      desk.hostGone()
      host.webContents.reload()
    }, LOGIN_SETTLE_MS)
  }
  cookies.on('changed', loginChanged)
  const displaysChanged = (): void => desk.displaysChanged()
  screen.on('display-added', displaysChanged)
  screen.on('display-removed', displaysChanged)
  screen.on('display-metrics-changed', displaysChanged)
  open()
  return {
    desk,
    close() {
      closing = true
      clearTimeout(settle)
      cookies.off('changed', loginChanged)
      screen.off('display-added', displaysChanged)
      screen.off('display-removed', displaysChanged)
      screen.off('display-metrics-changed', displaysChanged)
      desk.hostGone()
      if (host !== undefined && !host.isDestroyed()) host.destroy()
      host = undefined
    },
  }
}
