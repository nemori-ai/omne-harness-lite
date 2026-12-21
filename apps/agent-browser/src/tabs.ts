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
import type { BrowserCookie, HostProxy } from '@omne-harness/browser-host-local/host-protocol'
import type { HostTabs, SeatReading } from './control.ts'
import { SEAL_CHANNEL } from './page-report.ts'
import { SESSION_SEAL, TAB_SEAL, tabWindow, type Report } from './seal.ts'

/** An in-memory partition per identity; the prefix keeps any identity from naming a persistent one. */
export const partitionOf = (identity: string): string => `omne:${identity}`

type Tab = { readonly window: BrowserWindow; readonly identity: string }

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
}

/** The host's own debugger session on a tab keeps file choosers intercepted, whatever the driver does. */
async function watchChooser(contents: WebContents, report: Report): Promise<string> {
  contents.debugger.attach('1.3')
  contents.debugger.on('message', (_event, method) => {
    if (method === 'Page.fileChooserOpened') report(contents, { kind: 'chooser-refused' })
  })
  await contents.debugger.sendCommand('Page.enable')
  await contents.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true })
  const { targetInfo } = (await contents.debugger.sendCommand('Target.getTargetInfo')) as {
    targetInfo: { targetId: string }
  }
  return targetInfo.targetId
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
  /** The windows the person has now because a command showed them: the only ones that touch no seat. */
  readonly #onCommand = new WeakSet<BrowserWindow>()
  /** The front this host gave back that the system has not yet moved away; a show waits for it first. */
  #givingBack: Promise<void> | undefined
  #proxy: HostProxy | null = null

  constructor(preload: string, notices: HostNotices) {
    this.#preload = preload
    this.#notices = notices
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

  pasteboardSealed(contents: WebContents): boolean {
    const window = BrowserWindow.fromWebContents(contents)
    return window === null || !this.#onCommand.has(window)
  }

  #session(identity: string): Session {
    const session = sessions.fromPartition(partitionOf(identity))
    if (!this.#sealed.has(session)) {
      for (const seal of SESSION_SEAL) seal(session, this.#notices.report)
      session.cookies.on('changed', () => this.#notices.cookies(identity))
      this.#sealed.add(session)
    }
    this.#sessions.set(identity, session)
    return session
  }

  #closing = new Set<BrowserWindow>()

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
    try {
      for (const seal of TAB_SEAL) seal(contents, this.#notices.report)
      await window.loadURL('about:blank')
      const target = await watchChooser(contents, this.#notices.report)
      if (window.isDestroyed() || this.#closing.has(window)) {
        if (!window.isDestroyed()) window.destroy()
        throw new Error('tab closed during open')
      }
      this.#targets.set(contents, target)
      this.#byTarget.set(target, { window, identity })
      window.once('closed', () => {
        this.#byTarget.delete(target)
        this.#onCommand.delete(window)
      })
      window.on('close', event => {
        event.preventDefault()
        this.#hiddenByPerson(target, window)
      })
      window.on('minimize', () => this.#hiddenByPerson(target, window))
      return target
    } catch (failure) {
      if (!window.isDestroyed()) window.destroy()
      throw failure
    }
  }

  close(target: string): void {
    const tab = this.#byTarget.get(target)
    this.#byTarget.delete(target)
    if (tab !== undefined && !tab.window.isDestroyed()) tab.window.destroy()
  }

  async forget(identity: string): Promise<void> {
    for (const [target, tab] of this.#byTarget) if (tab.identity === identity) this.close(target)
    this.#sessions.delete(identity)
    const session = sessions.fromPartition(partitionOf(identity))
    await session.clearStorageData()
    await session.clearCache()
    await session.clearAuthCache()
  }

  async show(target: string): Promise<boolean> {
    const window = this.#byTarget.get(target)?.window
    if (window === undefined || window.isDestroyed()) return false
    await this.#givingBack
    if (window.isDestroyed()) return false
    const landing = Promise.all([
      window.isVisible() ? undefined : landed(window, 'show'),
      app.isActive() ? undefined : landed(app, 'did-become-active'),
    ])
    this.#onCommand.add(window)
    this.#pasteboard(window.webContents, false)
    if (window.isMinimized()) window.restore()
    window.show()
    app.focus({ steal: true })
    window.focus()
    await landing
    return true
  }

  hide(target: string): void {
    const window = this.#byTarget.get(target)?.window
    if (window !== undefined && !window.isDestroyed()) this.#putAway(window)
  }

  #putAway(window: BrowserWindow): void {
    if (!this.#onCommand.delete(window)) return
    this.#pasteboard(window.webContents, true)
    window.hide()
    if (this.anyShownOnCommand()) return
    this.#givingBack = app.isActive() ? landed(app, 'did-resign-active') : undefined
    app.hide()
  }

  #hiddenByPerson(target: string, window: BrowserWindow): void {
    if (!this.#onCommand.has(window)) return
    this.#putAway(window)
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
