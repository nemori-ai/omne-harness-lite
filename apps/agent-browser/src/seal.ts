import type { App, BrowserWindowConstructorOptions, Session, WebContents } from 'electron'
import {
  HOST_LIMITS,
  clip,
  type HostPageEvent,
} from '@omne-harness/browser-host-local/host-protocol'

/** Hands what a page did to whoever reports it; a contents the host does not know is dropped. */
export type Report = (contents: WebContents | null | undefined, happened: HostPageEvent) => void

/** Switches set before the app is ready: never the person's keychain, never their media keys, never AutomationControlled. */
export const HOST_SWITCHES: readonly (readonly [name: string, value?: string])[] = [
  ['use-mock-keychain'],
  ['disable-features', 'MediaSessionService'],
  ['disable-blink-features', 'AutomationControlled'],
]

const CHROME_VERSION = /Chrome\/(\d+(?:\.\d+)*)/u
const PLATFORM_TOKEN = /^Mozilla\/5\.0\s*\([^)]+\)/u

/** Standard Chrome User-Agent without Electron or host bundle tokens so mainstream sites and OAuth treat it as Chrome. */
export function browserUserAgent(raw: string): string {
  const platform =
    PLATFORM_TOKEN.exec(raw)?.[0] ?? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
  const chrome = CHROME_VERSION.exec(raw)?.[1] ?? (process.versions.chrome || '136.0.0.0')
  return `${platform} AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`
}

export function chromeBrandHeaders(userAgent: string): {
  readonly secChUa: string
  readonly secChUaMobile: string
  readonly secChUaPlatform: string
} {
  const major = CHROME_VERSION.exec(userAgent)?.[1]?.split('.')[0] ?? '136'
  return {
    secChUa: `"Chromium";v="${major}", "Google Chrome";v="${major}", "Not.A/Brand";v="99"`,
    secChUaMobile: '?0',
    secChUaPlatform: '"macOS"',
  }
}

export function applyStandardChromeIdentity(session: Session): void {
  const ua = browserUserAgent(session.getUserAgent())
  session.setUserAgent(ua)
  const brands = chromeBrandHeaders(ua)
  session.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders }
    headers['User-Agent'] = ua
    if ('sec-ch-ua' in headers || 'Sec-CH-UA' in headers) {
      delete headers['sec-ch-ua']
      headers['Sec-CH-UA'] = brands.secChUa
      delete headers['sec-ch-ua-mobile']
      headers['Sec-CH-UA-Mobile'] = brands.secChUaMobile
      delete headers['sec-ch-ua-platform']
      headers['Sec-CH-UA-Platform'] = brands.secChUaPlatform
    }
    callback({ requestHeaders: headers })
  })
}

export const tabWindow = (session: Session, preload: string): BrowserWindowConstructorOptions => ({
  show: false,
  width: 1280,
  height: 800,
  fullscreenable: false,
  webPreferences: {
    session,
    preload,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: true,
    backgroundThrottling: false,
    disableDialogs: true,
    spellcheck: false,
    disableBlinkFeatures: 'DocumentPictureInPictureAPI,EyeDropperAPI',
  },
})

const url = (value: string): string => clip(value, HOST_LIMITS.url)
const AUTH_PERMISSIONS = new Set(['storage-access', 'top-level-storage-access'])

export type SessionSealContext = Readonly<{
  report: Report
  isShownByPerson(contents: WebContents | null | undefined): boolean
}>

function handlePermissionRequest(
  context: SessionSealContext,
  contents: WebContents,
  permission: string,
  grant: (allow: boolean) => void,
): void {
  if (AUTH_PERMISSIONS.has(permission)) {
    grant(true)
    return
  }
  context.report(contents, {
    kind: 'permission-refused',
    permission: clip(permission, HOST_LIMITS.permission),
  })
  grant(false)
}

function handleDownload(
  context: SessionSealContext,
  event: Electron.Event,
  item: Electron.DownloadItem,
  contents: WebContents,
): void {
  if (context.isShownByPerson(contents)) return
  event.preventDefault()
  context.report(contents, { kind: 'download-refused', url: url(item.getURL()) })
}

/** What every identity's session enforces, installed once per session. */
export const SESSION_SEAL: readonly ((session: Session, context: SessionSealContext) => void)[] = [
  session => applyStandardChromeIdentity(session),
  (session, context) =>
    session.setPermissionRequestHandler((contents, permission, grant) =>
      handlePermissionRequest(context, contents, permission, grant),
    ),
  session =>
    session.setPermissionCheckHandler((_contents, permission) => AUTH_PERMISSIONS.has(permission)),
  session => session.setDevicePermissionHandler(() => false),
  session => session.setDisplayMediaRequestHandler((_request, give) => give(null)),
  (session, context) =>
    session.on('will-download', (event, item, contents) =>
      handleDownload(context, event, item, contents),
    ),
]

export type PopupOptions = Readonly<{
  session: Session
  preload: string
  parent: Electron.BrowserWindow
  onPopupCreated: (popup: Electron.BrowserWindow) => void
}>

const SAFE_POPUP_SCHEME = /^https?:/iu

export function handleWindowOpen(
  contents: WebContents,
  details: Electron.HandlerDetails,
  context: SessionSealContext,
  popup: PopupOptions | null,
): Electron.WindowOpenHandlerResponse {
  if (popup !== null && context.isShownByPerson(contents) && SAFE_POPUP_SCHEME.test(details.url)) {
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        parent: popup.parent,
        width: 560,
        height: 700,
        show: true,
        fullscreenable: false,
        webPreferences: {
          session: popup.session,
          preload: popup.preload,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          nodeIntegrationInSubFrames: true,
          backgroundThrottling: false,
          disableDialogs: true,
          spellcheck: false,
          disableBlinkFeatures: 'DocumentPictureInPictureAPI,EyeDropperAPI',
        },
      },
    }
  }
  context.report(contents, { kind: 'window-refused', url: url(details.url) })
  return { action: 'deny' }
}

/** What every tab enforces, installed when its window is made. */
export const TAB_SEAL: readonly ((
  contents: WebContents,
  context: SessionSealContext,
  popup: PopupOptions | null,
) => void)[] = [
  contents => contents.setAudioMuted(true),
  (contents, context, popup) => {
    contents.setWindowOpenHandler(details => handleWindowOpen(contents, details, context, popup))
    if (popup !== null) {
      contents.on('did-create-window', created => popup.onPopupCreated(created))
    }
  },
  contents => contents.on('will-prevent-unload', event => event.preventDefault()),
  (contents, context) =>
    contents.on('did-navigate', (_event, to) =>
      context.report(contents, { kind: 'navigated', url: url(to) }),
    ),
  (contents, context) =>
    contents.on('did-navigate-in-page', (_event, to, isMainFrame) => {
      if (isMainFrame) context.report(contents, { kind: 'navigated', url: url(to) })
    }),
]

/** What the whole host refuses: never a certificate from the person's keychain. */
export const APP_SEAL: readonly ((app: App) => void)[] = [
  app =>
    app.on('select-client-certificate', (event, _contents, _url, _list, choose) => {
      event.preventDefault()
      choose()
    }),
]
