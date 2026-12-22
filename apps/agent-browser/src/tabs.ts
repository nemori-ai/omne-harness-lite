import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  BrowserWindow,
  app,
  session as sessions,
  type Cookie,
  type CookiesSetDetails,
  type ProxyConfig,
  type Session,
  type WebContents,
} from 'electron'
import type {
  BrowserCookie,
  BrowserStorageOrigin,
  HostProxy,
} from '@omne-harness/browser-host-local/host-protocol'
import type { HostTabs, SeatReading } from './control.ts'
import { SEAL_CHANNEL, STORAGE_SEED_CHANNEL, readStorageSnapshot } from './page-report.ts'
import { SESSION_SEAL, TAB_SEAL, tabWindow, type Report, type SessionSealContext } from './seal.ts'

export const partitionOf = (identity: string): string => `omne:${identity}`

type Tab = {
  readonly window: BrowserWindow
  readonly identity: string
  readonly popups: Set<BrowserWindow>
}

const LANDING_MS = 2_000

/** The system shows windows and moves the front after the call that asks for it, and says so in an event. */
async function landed(emitter: NodeJS.EventEmitter, event: string): Promise<void> {
  const stop = new AbortController()
  try {
    await Promise.race([
      once(emitter, event, { signal: stop.signal }),
      sleep(LANDING_MS, undefined, { signal: stop.signal }),
    ])
  } finally {
    stop.abort()
  }
}

export type HostNotices = {
  readonly report: Report
  readonly hidden: (target: string) => void
  readonly cookies: (identity: string) => void
  readonly storage: (identity: string) => void
}

/** The host's own debugger session on a tab intercepts file choosers while hidden, and releases interception when the person has the window. */
async function watchChooser(
  contents: WebContents,
  report: Report,
  isShownByPerson: () => boolean,
): Promise<string> {
  contents.debugger.attach('1.3')
  contents.debugger.on('message', (_event, method) => {
    if (method === 'Page.fileChooserOpened' && !isShownByPerson())
      report(contents, { kind: 'chooser-refused' })
  })
  await contents.debugger.sendCommand('Page.enable')
  await contents.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true })
  const { targetInfo } = (await contents.debugger.sendCommand('Target.getTargetInfo')) as {
    targetInfo: { targetId: string }
  }
  return targetInfo.targetId
}

async function setFileChooserIntercept(contents: WebContents, enabled: boolean): Promise<void> {
  try {
    if (!contents.isDestroyed() && contents.debugger.isAttached()) {
      await contents.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled })
    }
  } catch {}
}

const exported = (cookie: Cookie): BrowserCookie => ({
  name: cookie.name,
  value: cookie.value,
  domain: cookie.domain ?? '',
  hostOnly: cookie.hostOnly ?? false,
  path: cookie.path ?? '/',
  secure: cookie.secure ?? false,
  httpOnly: cookie.httpOnly ?? false,
  sameSite: cookie.sameSite,
  expires: cookie.session === true ? null : (cookie.expirationDate ?? null),
})

/** A host-only cookie is written by its url alone, so it stays host-only. */
const imported = (cookie: BrowserCookie): CookiesSetDetails => ({
  url: `${cookie.secure ? 'https' : 'http'}://${cookie.domain.replace(/^\./, '')}${cookie.path}`,
  name: cookie.name,
  value: cookie.value,
  ...(cookie.hostOnly ? {} : { domain: cookie.domain }),
  path: cookie.path,
  secure: cookie.secure,
  httpOnly: cookie.httpOnly,
  sameSite: cookie.sameSite,
  ...(cookie.expires === null ? {} : { expirationDate: cookie.expires }),
})

const electronProxyOf = (proxy: HostProxy | null): ProxyConfig =>
  proxy === null
    ? { mode: 'system' }
    : {
        mode: 'fixed_servers',
        proxyRules: proxy.rules,
        ...(proxy.bypass === null ? {} : { proxyBypassRules: proxy.bypass }),
      }

export class WindowTabs implements HostTabs {
  readonly #preload: string
  readonly #notices: HostNotices
  readonly #byTarget = new Map<string, Tab>()
  readonly #targets = new WeakMap<WebContents, string>()
  readonly #sealed = new WeakSet<Session>()
  readonly #sessions = new Map<string, Session>()
  readonly #proxied = new WeakMap<Session, HostProxy | null>()
  /** The windows the person has now because a command showed them (and their OAuth popups): the only ones that touch no seat. */
  readonly #onCommand = new WeakSet<BrowserWindow>()
  readonly #popups = new WeakSet<WebContents>()
  /** The front this host gave back that the system has not yet moved away; a show waits for it first. */
  #givingBack: Promise<void> | undefined
  #proxy: HostProxy | null = null
  readonly #storage = new Map<string, Map<string, Record<string, string>>>()
  readonly #sealContext: SessionSealContext

  constructor(preload: string, notices: HostNotices) {
    this.#preload = preload
    this.#notices = notices
    this.#sealContext = {
      report: notices.report,
      isShownByPerson: contents => this.#isContentsShown(contents),
    }
  }

  #isContentsShown(contents: WebContents | null | undefined): boolean {
    if (contents === null || contents === undefined || contents.isDestroyed()) return false
    const window = BrowserWindow.fromWebContents(contents)
    return window !== null && this.#onCommand.has(window)
  }

  targetOf(contents: WebContents | null | undefined): string | undefined {
    return contents === null || contents === undefined ? undefined : this.#targets.get(contents)
  }

  shownOnCommand(window: BrowserWindow): boolean {
    return this.#onCommand.has(window)
  }

  anyShownOnCommand(): boolean {
    return BrowserWindow.getAllWindows().some(window => this.#onCommand.has(window))
  }

  isPopup(contents: WebContents): boolean {
    return this.#popups.has(contents)
  }

  pasteboardSealed(contents: WebContents): boolean {
    return !this.#isContentsShown(contents)
  }

  identityOf(contents: WebContents): string | undefined {
    return this.#targets.get(contents) === undefined
      ? undefined
      : this.#byTarget.get(this.#targets.get(contents) as string)?.identity
  }

  storageSeed(contents: WebContents, origin: unknown): Record<string, string> {
    const identity = this.identityOf(contents)
    if (identity === undefined || typeof origin !== 'string') return {}
    return { ...this.#storage.get(identity)?.get(origin) }
  }

  #recordStorage(identity: string, origin: string, items: Record<string, string>): void {
    const kept = this.#storage.get(identity) ?? new Map<string, Record<string, string>>()
    const before = JSON.stringify(kept.get(origin) ?? {})
    const merged = { ...kept.get(origin), ...items }
    if (JSON.stringify(merged) === before) return
    kept.set(origin, merged)
    this.#storage.set(identity, kept)
    this.#notices.storage(identity)
  }

  heardStorage(contents: WebContents, raw: unknown): void {
    const identity = this.identityOf(contents)
    const seen = readStorageSnapshot(raw)
    if (identity === undefined || seen === undefined) return
    this.#recordStorage(identity, seen.origin, { ...seen.items })
  }

  async #captureFrame(identity: string, frame: WebContents['mainFrame']): Promise<void> {
    if (!/^https?:\/\//u.test(frame.url)) return
    try {
      const text = (await frame.executeJavaScript(
        'JSON.stringify(Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(k => k !== null).map(k => [k, localStorage.getItem(k)])))',
      )) as unknown
      if (typeof text !== 'string') return
      const parsed: unknown = JSON.parse(text)
      if (typeof parsed !== 'object' || parsed === null) return
      const items: Record<string, string> = {}
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>))
        if (typeof value === 'string') items[key] = value
      this.#recordStorage(identity, new URL(frame.url).origin, items)
    } catch {}
  }

  async #captureContents(identity: string, contents: WebContents): Promise<void> {
    if (contents.isDestroyed()) return
    for (const frame of contents.mainFrame.framesInSubtree)
      await this.#captureFrame(identity, frame)
  }

  async #captureIdentity(identity: string): Promise<void> {
    for (const tab of this.#byTarget.values()) {
      if (tab.identity !== identity) continue
      await this.#captureContents(identity, tab.window.webContents)
    }
  }

  async exportStorage(identity: string): Promise<readonly BrowserStorageOrigin[]> {
    await this.#captureIdentity(identity)
    return [
      ...(this.#storage.get(identity) ?? new Map<string, Record<string, string>>()).entries(),
    ].map(([origin, items]) => ({ origin, items: { ...items } }))
  }

  async importStorage(identity: string, origins: readonly BrowserStorageOrigin[]): Promise<void> {
    const kept = this.#storage.get(identity) ?? new Map<string, Record<string, string>>()
    for (const { origin, items } of origins) kept.set(origin, { ...items })
    this.#storage.set(identity, kept)
    for (const tab of this.#byTarget.values()) {
      if (tab.identity !== identity || tab.window.isDestroyed()) continue
      for (const frame of tab.window.webContents.mainFrame.framesInSubtree) {
        if (!/^https?:\/\//u.test(frame.url)) continue
        const seed = kept.get(new URL(frame.url).origin)
        if (seed !== undefined) frame.send(STORAGE_SEED_CHANNEL, seed)
      }
    }
  }

  #session(identity: string): Session {
    const session = sessions.fromPartition(partitionOf(identity))
    if (!this.#sealed.has(session)) {
      for (const seal of SESSION_SEAL) seal(session, this.#sealContext)
      session.cookies.on('changed', () => this.#notices.cookies(identity))
      this.#sealed.add(session)
    }
    this.#sessions.set(identity, session)
    return session
  }

  #closing = new Set<BrowserWindow>()

  #attachPopup(popups: Set<BrowserWindow>, popup: BrowserWindow): void {
    this.#onCommand.add(popup)
    this.#popups.add(popup.webContents)
    popups.add(popup)
    popup.webContents.setAudioMuted(true)
    popup.once('closed', () => {
      popups.delete(popup)
      this.#onCommand.delete(popup)
    })
  }

  async open(identity: string): Promise<string> {
    const session = this.#session(identity)
    if (this.#proxied.get(session) !== this.#proxy) {
      if (this.#proxy !== null || this.#proxied.has(session)) {
        await session.setProxy(electronProxyOf(this.#proxy))
      }
      this.#proxied.set(session, this.#proxy)
    }
    const window = new BrowserWindow(tabWindow(session, this.#preload))
    const contents = window.webContents
    const popups = new Set<BrowserWindow>()
    try {
      const popupOptions = {
        session,
        preload: this.#preload,
        parent: window,
        onPopupCreated: (created: BrowserWindow) => this.#attachPopup(popups, created),
      }
      for (const seal of TAB_SEAL) seal(contents, this.#sealContext, popupOptions)
      await window.loadURL('about:blank')
      const target = await watchChooser(contents, this.#notices.report, () =>
        this.#onCommand.has(window),
      )
      if (window.isDestroyed() || this.#closing.has(window)) {
        if (!window.isDestroyed()) window.destroy()
        throw new Error('tab closed during open')
      }
      this.#targets.set(contents, target)
      this.#byTarget.set(target, { window, identity, popups })
      window.once('closed', () => {
        this.#closePopups(popups)
        this.#byTarget.delete(target)
        this.#onCommand.delete(window)
      })
      window.on('close', event => {
        event.preventDefault()
        this.#hiddenByPerson(target, window, popups)
      })
      window.on('minimize', () => this.#hiddenByPerson(target, window, popups))
      return target
    } catch (failure) {
      this.#closePopups(popups)
      if (!window.isDestroyed()) window.destroy()
      throw failure
    }
  }

  #closePopups(popups: Set<BrowserWindow>): void {
    for (const popup of popups) {
      popups.delete(popup)
      this.#onCommand.delete(popup)
      if (!popup.isDestroyed()) popup.destroy()
    }
  }

  close(target: string): void {
    const tab = this.#byTarget.get(target)
    this.#byTarget.delete(target)
    if (tab !== undefined) {
      if (!tab.window.isDestroyed()) {
        void this.#captureContents(tab.identity, tab.window.webContents).finally(() => {
          if (!tab.window.isDestroyed()) tab.window.destroy()
        })
      }
      this.#closePopups(tab.popups)
    }
  }

  async forget(identity: string): Promise<void> {
    for (const [target, tab] of this.#byTarget) if (tab.identity === identity) this.close(target)
    this.#storage.delete(identity)
    this.#sessions.delete(identity)
    const session = sessions.fromPartition(partitionOf(identity))
    await session.clearStorageData()
    await session.clearCache()
    await session.clearAuthCache()
  }

  async show(target: string): Promise<boolean> {
    const tab = this.#byTarget.get(target)
    const window = tab?.window
    if (window === undefined || window.isDestroyed()) return false
    await this.#givingBack
    if (window.isDestroyed()) return false
    const landing = Promise.all([
      window.isVisible() ? undefined : landed(window, 'show'),
      app.isActive() ? undefined : landed(app, 'did-become-active'),
    ])
    this.#onCommand.add(window)
    this.#pasteboard(window.webContents, false)
    await setFileChooserIntercept(window.webContents, false)
    if (window.isMinimized()) window.restore()
    window.show()
    app.focus({ steal: true })
    window.focus()
    await landing
    return true
  }

  hide(target: string): void {
    const tab = this.#byTarget.get(target)
    if (tab !== undefined && !tab.window.isDestroyed()) {
      void this.#captureContents(tab.identity, tab.window.webContents)
      this.#putAway(tab.window, tab.popups)
    }
  }

  #putAway(window: BrowserWindow, popups: Set<BrowserWindow>): void {
    if (!this.#onCommand.delete(window)) return
    this.#closePopups(popups)
    this.#pasteboard(window.webContents, true)
    void setFileChooserIntercept(window.webContents, true)
    window.hide()
    if (this.anyShownOnCommand()) return
    this.#givingBack = app.isActive() ? landed(app, 'did-resign-active') : undefined
    app.hide()
  }

  #hiddenByPerson(target: string, window: BrowserWindow, popups: Set<BrowserWindow>): void {
    if (!this.#onCommand.has(window)) return
    this.#putAway(window, popups)
    this.#notices.hidden(target)
  }

  #pasteboard(contents: WebContents, sealed: boolean): void {
    for (const frame of contents.mainFrame.framesInSubtree) frame.send(SEAL_CHANNEL, sealed)
  }

  seat(): SeatReading {
    const windows = BrowserWindow.getAllWindows()
    return {
      visible: windows.filter(window => window.isVisible() && !this.#onCommand.has(window)).length,
      unmuted: windows.filter(window => !window.webContents.isAudioMuted()).length,
    }
  }

  async export(identity: string): Promise<readonly BrowserCookie[]> {
    return (await this.#session(identity).cookies.get({})).map(exported)
  }

  async import(identity: string, cookies: readonly BrowserCookie[]): Promise<void> {
    const session = this.#session(identity)
    for (const cookie of cookies) await session.cookies.set(imported(cookie))
  }

  proxyCredentials(): { readonly username: string; readonly password: string } | null {
    return this.#proxy?.username !== null && this.#proxy?.username !== undefined
      ? { username: this.#proxy.username, password: this.#proxy.password ?? '' }
      : null
  }

  async proxy(next: HostProxy | null): Promise<void> {
    this.#proxy = next
    for (const session of this.#sessions.values()) {
      await session.setProxy(electronProxyOf(next))
      await session.closeAllConnections()
      this.#proxied.set(session, next)
    }
  }
}
