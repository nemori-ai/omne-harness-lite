import { installPreviewHost } from './preview-host.ts'
import { installPlaceHost } from './place-host.ts'
import { installSaveHost } from './save-host.ts'
import { writeSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import {
  app,
  ipcMain,
  Menu,
  nativeTheme,
  powerMonitor,
  safeStorage,
  session,
  type BrowserWindow,
  type WebContents,
} from 'electron'
import { CONNECTION_IPC } from '../shared/desktop-bridge.ts'
import { runsHere } from '../shared/place-bridge.ts'
import { PAGE_VERSION_EVENT } from '../shared/page-version.ts'
import { homedir } from 'node:os'
import { chooseServer } from './local-server.ts'
import {
  BUILD_PROFILE_MESSAGE,
  COOKIE_KEY_CHECKED_MESSAGE,
  COOKIE_KEY_MISMATCH_MESSAGE,
  COOKIE_KEY_NO_PROBE_MESSAGE,
  COOKIE_KEY_NOT_STORED_MESSAGE,
  COOKIE_KEY_SKIPPED_MESSAGE,
  COOKIE_KEY_STORED_MESSAGE,
  COOKIE_KEY_UNKNOWN_MESSAGE,
  COOKIE_KEY_WRITER_SWITCH,
} from '../startup-signals.ts'
import { appMenuTemplate, PAGE_BACK } from './app-menu.ts'
import { firstRoute, serveAppProtocol, serveIsolatedProtocol } from './app-protocol.ts'
import { APP_HOST, INTERNAL_ORIGIN } from './app-url.ts'
import { COOKIE_JAR_ORIGIN, createCookieJar, flushForQuit } from './cookie-jar.ts'
import {
  checkCookieKeyProbe,
  COOKIE_KEY_PROBE_TEXT,
  cookieKeyProbeLine,
  type CookieKeyOutcome,
  cookieKeyWriterCrashHandler,
  storeCookieKeyFirst,
} from './cookie-key.ts'
import { deviceFigureDeps, deviceScreenDeps, watchMainWindow } from './desk-window.ts'
import { captureOf, deviceShotRoute } from './device-shot.ts'
import { deviceViewRoute } from './device-view.ts'
import { openLookWindow } from './look-window.ts'
import { developmentHost } from './dev-host.ts'
import { deviceFigure } from './device-figure.ts'
import type { DeviceObserve } from './device-observe.ts'
import { observeParts } from './observe-host.ts'
import { keptFile, openWidgetHost, type WidgetHostWindow } from './widget-window.ts'
import { deviceScreenRoute } from './device-screen.ts'
import { closeWindow, quitInOrder } from './leaving.ts'
import { createLogger, type Logger } from './log.ts'
import { tryCandidate } from './page-candidate.ts'
import { serverOffers } from './page-offers.ts'
import { watchMount, watchStable } from './page-mount.ts'
import { lookForIdle } from './page-idle.ts'
import { PAGE_TRIAL, pageSettings, shippedKeys, type PageSettings } from './page-settings.ts'
import { installRequest, pageUpdates, type PageUpdates } from './page-update.ts'
import { pageVersions } from './page-versions.ts'
import type { UtilityState } from './recovery.ts'
import { refuseRemoteDebugging } from './remote-debugging.ts'
import { startServerProcess } from './utility-process.ts'
import { installVisualIpc } from './visual-ipc.ts'
import { followVisualTheme, isTrustedSender, pageBackground } from './visual-look.ts'
import { createVisualMirror } from './visual-mirror.ts'
import { APP_PARTITION, openAppWindow, registerAppScheme, type UtilityWatch } from './window.ts'
import { windowStateFile } from './window-state.ts'

const DTLS_13_INSIDE_ICE_CHECKS =
  'WebRTC-ForceDtls13/Enabled/WebRTC-Sctp-Snap/Enabled/WebRTC-IceHandshakeDtls/Enabled/'
app.commandLine.appendSwitch('force-fieldtrials', DTLS_13_INSIDE_ICE_CHECKS)

if (OMNE_BUILD_PROFILE === 'release') refuseRemoteDebugging()

function focus(window: BrowserWindow | undefined): void {
  if (window === undefined) return
  if (window.isMinimized()) window.restore()
  window.focus()
}

function utilityWatch(retry: () => void): UtilityWatch & { set(state: UtilityState): void } {
  let current: UtilityState = 'starting'
  const listeners = new Set<(state: UtilityState) => void>()
  return {
    current: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    set(state) {
      current = state
      for (const listener of listeners) listener(state)
    },
    retry,
  }
}

const PAGE_BUSY = 'globalThis.omnePageBusy?.() ?? true'
const pageBack = { run: (): void => undefined, can: (): boolean => false }

function refreshPageBack(): void {
  const item = Menu.getApplicationMenu()?.getMenuItemById(PAGE_BACK)
  if (item !== null && item !== undefined) item.enabled = pageBack.can()
}

function followPageUpdates(
  updates: PageUpdates,
  settings: PageSettings,
  page: () => WebContents | undefined,
): void {
  pageBack.run = () => void updates.back().finally(refreshPageBack)
  pageBack.can = updates.canGoBack
  refreshPageBack()
  setInterval(() => void updates.offer(), settings.checkEveryMs).unref()
  const look = () =>
    void lookForIdle({
      thresholdMs: settings.idleMs,
      idleSeconds: () => powerMonitor.getSystemIdleTime(),
      pageBusy: async () => (await page()?.executeJavaScript(PAGE_BUSY, true)) !== false,
      waiting: updates.waiting,
      idle: () => updates.answer({ kind: 'idle' }),
    })
  setInterval(look, Math.min(30_000, settings.idleMs)).unref()
}

let observing: Pick<DeviceObserve, 'lends' | 'person'> | undefined

function setAppMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      appMenuTemplate({
        platform: process.platform,
        release: OMNE_BUILD_PROFILE === 'release',
        appName: app.name,
        pageBack: () => pageBack.run(),
        observing: observing?.lends() ?? [],
        observe: (lend, act) => observing?.person(lend, act),
      }),
    ),
  )
  refreshPageBack()
}

function followObserving(observe: DeviceObserve): void {
  observing = observe
  observe.changed(setAppMenu)
}

function deskWidgets(
  cookies: Electron.Cookies,
  log: Logger,
  showMain: () => void,
): WidgetHostWindow | undefined {
  if (process.platform !== 'darwin') return undefined
  const kept = keptFile(join(app.getPath('userData'), 'desk-widgets.json'), log)
  return openWidgetHost(kept, cookies, log, { showMain, quit: () => app.quit() })
}

async function main(log: Logger, cookieKey: CookieKeyOutcome): Promise<void> {
  await app.whenReady()
  setAppMenu()
  const builtinRoot = fileURLToPath(new URL('../page/', import.meta.url))
  const shipped = shippedKeys(
    fileURLToPath(new URL('../config/publisher-keys.json', import.meta.url)),
  )
  if (shipped.problem !== undefined)
    log.error({ problem: shipped.problem }, 'page version: no keys')
  const settings = pageSettings(process.env, shipped.keys)
  const versions = pageVersions({
    userData: app.getPath('userData'),
    builtinRoot,
    publisherKeys: settings.publisherKeys,
  })
  const started = await versions.serving()
  let pageRoot = started.root
  const chosen = chooseServer({ platform: process.platform, env: process.env, home: homedir() })
  if (chosen.problem !== undefined) log.warn({ problem: chosen.problem }, 'server address: default')
  const server = chosen.origin
  const utilityPath = fileURLToPath(new URL('../utility/entry.js', import.meta.url))
  const appSession = session.fromPartition(APP_PARTITION)
  // One utility process for the app, not per window: it outlives windows, reloads and crashes.
  const utility = utilityWatch(() => void forwarding.restart().catch(() => {}))
  const forwarding = startServerProcess({
    onLifecycle: ({ state }) => utility.set(state),
    utilityPath,
    env: () => ({ OMNE_SERVER: server, OMNE_PAGE_ROOT: pageRoot }),
    log,
  })
  const contents = () => window?.webContents
  const cookies = createCookieJar({
    store: appSession.cookies,
    hosts: [new URL(COOKIE_JAR_ORIGIN).hostname, new URL(INTERNAL_ORIGIN).hostname, APP_HOST],
    log,
  })
  const offers = serverOffers({
    upstream: forwarding.fetch,
    cookies,
    userData: app.getPath('userData'),
    servingRoot: () => pageRoot,
    log,
  })
  const updates = pageUpdates(
    {
      versions,
      async serve(serving) {
        pageRoot = serving.root
        await forwarding.restart()
        contents()?.reloadIgnoringCache()
      },
      nudge() {
        refreshPageBack()
        void contents()
          ?.executeJavaScript(`window.dispatchEvent(new Event('${PAGE_VERSION_EVENT}'))`, true)
          .catch(() => {})
      },
      candidate: root =>
        tryCandidate({ pageRoot: root, server, utilityPath, deadlineMs: settings.mountMs, log }),
      window: {
        watch: async () => {
          const now = contents()
          return now === undefined ? 'closed' : watchMount(now, settings.mountMs)
        },
        stable: async () => {
          const now = contents()
          return now !== undefined && (await watchStable(now, settings.stableMs))
        },
        reload: () => contents()?.reloadIgnoringCache(),
        after: ms => delay(ms),
      },
      config: PAGE_TRIAL,
      log,
      offers,
      changed: refreshPageBack,
    },
    started,
  )
  const figure = deviceFigure(deviceFigureDeps(() => window))
  const watching = observeParts(app.isPackaged, process.pid)
  followObserving(watching.observe)
  let widgets: WidgetHostWindow | undefined
  serveAppProtocol(appSession, {
    upstream: forwarding.fetch,
    cookies,
    log,
    local: firstRoute([
      updates.route,
      figure.route,
      watching.route,
      watching.observe.route,
      request => widgets?.desk.route(request),
      deviceViewRoute({ open: openLookWindow, deadlineMs: settings.mountMs }),
      deviceShotRoute(() =>
        window?.isDestroyed() === false ? captureOf(window.webContents) : undefined,
      ),
      deviceScreenRoute(deviceScreenDeps(() => window)),
    ]),
  })
  serveIsolatedProtocol(appSession, forwarding.fetch)
  void forwarding
    .ready()
    .then(() => updates.offer())
    .catch(() => {})
  followPageUpdates(updates, settings, contents)
  let window: BrowserWindow | undefined
  const visual = createVisualMirror(app.getPath('userData'), { log })
  const stopLook = followVisualTheme(visual, nativeTheme, () => (window ? [window] : []))
  installVisualIpc(ipcMain, visual, event => isTrustedSender(event, window), log)
  ipcMain.handle(
    CONNECTION_IPC.read,
    event => isTrustedSender(event, window) && utility.current() === 'held',
  )
  const saved = windowStateFile(join(app.getPath('userData'), 'window-state.json'))
  const openMain = (): BrowserWindow => {
    const opened = openAppWindow(saved, utility, log, updates.onTrial, {
      preload: fileURLToPath(new URL('../preload/preload.cjs', import.meta.url)),
      background: pageBackground(visual.theme(), nativeTheme.shouldUseDarkColors),
      serverHere: runsHere(server),
    })
    const hosts = [installPreviewHost, installSaveHost, installPlaceHost]
    for (const stop of hosts.map(host => host(ipcMain, () => window))) opened.once('closed', stop)
    watchMainWindow(opened, figure)
    watchMainWindow(opened, { ...figure, pageGone: () => watching.observe.pageGone() })
    opened.on('closed', () => {
      if (window === opened) window = undefined
    })
    window = opened
    return opened
  }
  openMain()
  updates.resume()
  const install = (argv: readonly string[]): void => {
    const directory = installRequest(argv)
    if (directory !== undefined) void updates.install(directory)
  }
  install(process.argv)
  widgets = deskWidgets(appSession.cookies, log, () => focus(window ?? openMain()))
  checkCookieKey(log, cookieKey)
  developmentHost?.watchPage(builtinRoot, () => window?.webContents.reloadIgnoringCache())
  followAppEvents(() => window, openMain, install)
  const close = () => closeWindow(window)
  quitCleanly(close, () => {
    visual.retryPending()
    widgets?.close()
    stopLook()
    return Promise.allSettled([forwarding.shutdown(), flushForQuit(appSession.cookies, log)])
  })
}

function followAppEvents(
  current: () => BrowserWindow | undefined,
  open: () => BrowserWindow,
  install: (argv: readonly string[]) => void,
): void {
  app.on('second-instance', (_event, argv) => {
    install(argv)
    focus(current() ?? open())
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('activate', () => {
    if (current() === undefined) open()
  })
}

function quitCleanly(close: () => Promise<boolean>, putAway: () => Promise<unknown>): void {
  app.on('before-quit', quitInOrder({ close, putAway, quit: () => app.quit() }))
}

function start(): void {
  const log = createLogger()
  // Electron shows a blocking dialog for an uncaught main-process error; the app logs and goes on.
  process.on('uncaughtException', err =>
    log.error({ err }, 'uncaught exception in the main process'),
  )
  process.on('unhandledRejection', err =>
    log.error({ err }, 'unhandled rejection in the main process'),
  )
  log.info({ buildProfile: OMNE_BUILD_PROFILE }, BUILD_PROFILE_MESSAGE)
  if (OMNE_BUILD_PROFILE !== 'release') globalThis.desktopBuildProfile = OMNE_BUILD_PROFILE

  // From appData: asking for the default userData creates the installed app's directory.
  if (developmentHost !== undefined && !app.commandLine.hasSwitch('user-data-dir'))
    app.setPath(
      'userData',
      join(app.getPath('appData'), `${app.getName()}-${developmentHost.userDataSuffix}`),
    )
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }
  const cookieKey: CookieKeyOutcome =
    OMNE_BUILD_PROFILE === 'dev'
      ? { kind: 'none' }
      : storeCookieKeyFirst({
          platform: process.platform,
          userData: app.getPath('userData'),
          execPath: process.execPath,
          appPath: process.defaultApp ? app.getAppPath() : undefined,
          appVersion: app.getVersion(),
        })
  logCookieKey(log, cookieKey)
  app.enableSandbox()
  registerAppScheme()
  main(log, cookieKey).catch((failure: unknown) => {
    log.error({ err: failure }, 'startup failed')
    app.exit(1)
  })
}

/** What an unstored key costs: only a packaged app encrypts its cookies. */
const unstoredKeyRisk = (): string =>
  app.isPackaged
    ? "a crash in this launch's first ~10 s loses its persistent cookies"
    : 'this unpackaged launch does not encrypt its cookies, so they are not at risk'

function logCookieKey(log: Logger, cookieKey: CookieKeyOutcome): void {
  if (cookieKey.kind === 'skipped')
    log.warn({ failedAt: cookieKey.failedAt, risk: unstoredKeyRisk() }, COOKIE_KEY_SKIPPED_MESSAGE)
  if (cookieKey.kind !== 'ran') return
  const { ms, status, error, readError } = cookieKey
  if (cookieKey.key === 'stored') log.info({ ms }, COOKIE_KEY_STORED_MESSAGE)
  else if (cookieKey.key === 'missing')
    log.warn({ ms, status, error, risk: unstoredKeyRisk() }, COOKIE_KEY_NOT_STORED_MESSAGE)
  else log.warn({ ms, status, error, reason: readError }, COOKIE_KEY_UNKNOWN_MESSAGE)
}

/** Once the window is on its way: whether this launch runs on the key its writer stored. */
function checkCookieKey(log: Logger, cookieKey: CookieKeyOutcome): void {
  if (cookieKey.kind !== 'ran' || cookieKey.key !== 'stored') return
  if (cookieKey.probe === undefined) return void log.warn({}, COOKIE_KEY_NO_PROBE_MESSAGE)
  const checked = checkCookieKeyProbe(cookieKey.probe, sealed => safeStorage.decryptString(sealed))
  if (checked.ok) log.info({}, COOKIE_KEY_CHECKED_MESSAGE)
  else log.error({ reason: checked.reason, risk: unstoredKeyRisk() }, COOKIE_KEY_MISMATCH_MESSAGE)
}

/** The copy: no log, no lock, no window; Chromium makes the key, the clean quit writes it. */
function runCookieKeyWriter(): void {
  const crash = cookieKeyWriterCrashHandler(code => process.exit(code))
  process.on('uncaughtException', crash)
  process.on('unhandledRejection', crash)
  app.disableHardwareAcceleration()
  void app.whenReady().then(() => {
    try {
      if (safeStorage.isEncryptionAvailable())
        writeSync(1, cookieKeyProbeLine(safeStorage.encryptString(COOKIE_KEY_PROBE_TEXT)))
    } catch {}
    app.quit()
  })
}

const keyWriter =
  OMNE_BUILD_PROFILE !== 'dev' &&
  process.platform === 'win32' &&
  app.commandLine.hasSwitch(COOKIE_KEY_WRITER_SWITCH)
if (keyWriter) runCookieKeyWriter()
else start()
