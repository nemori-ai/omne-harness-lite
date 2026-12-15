import type { App, BrowserWindowConstructorOptions, Session, WebContents } from 'electron'
import { HOST_LIMITS, clip } from '@omne-harness/browser-host-local/host-protocol'
import type { PageEvent } from '@omne-harness/execution-environment-contract'

/** Hands what a page did to whoever reports it; a contents the host does not know is dropped. */
export type Report = (contents: WebContents | null | undefined, happened: PageEvent) => void

/** Switches set before the app is ready: never the person's keychain, never their media keys. */
export const HOST_SWITCHES: readonly (readonly [name: string, value?: string])[] = [
  ['use-mock-keychain'],
  ['disable-features', 'MediaSessionService'],
]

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

/** What every identity's session refuses, installed once per session. */
export const SESSION_SEAL: readonly ((session: Session, report: Report) => void)[] = [
  (session, report) =>
    session.setPermissionRequestHandler((contents, permission, grant) => {
      report(contents, {
        kind: 'permission-refused',
        permission: clip(permission, HOST_LIMITS.permission),
      })
      grant(false)
    }),
  session => session.setPermissionCheckHandler(() => false),
  session => session.setDevicePermissionHandler(() => false),
  session => session.setDisplayMediaRequestHandler((_request, give) => give(null)),
  (session, report) =>
    session.on('will-download', (event, item, contents) => {
      event.preventDefault()
      report(contents, { kind: 'download-refused', url: url(item.getURL()) })
    }),
]

/** What every tab refuses, installed when its window is made. */
export const TAB_SEAL: readonly ((contents: WebContents, report: Report) => void)[] = [
  contents => contents.setAudioMuted(true),
  (contents, report) =>
    contents.setWindowOpenHandler(details => {
      report(contents, { kind: 'window-refused', url: url(details.url) })
      return { action: 'deny' }
    }),
  contents => contents.on('will-prevent-unload', event => event.preventDefault()),
  (contents, report) =>
    contents.on('did-navigate', (_event, to) =>
      report(contents, { kind: 'navigated', url: url(to) }),
    ),
  (contents, report) =>
    contents.on('did-navigate-in-page', (_event, to, isMainFrame) => {
      if (isMainFrame) report(contents, { kind: 'navigated', url: url(to) })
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
