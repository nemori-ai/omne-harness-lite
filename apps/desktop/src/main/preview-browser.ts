import { BrowserWindow, WebContentsView, session, shell, type Session } from 'electron'
import { randomUUID } from 'node:crypto'
import {
  DOCUMENT_SCHEME,
  DOCUMENT_URL,
  webUrl,
  type WebPreviewCommand,
  type WebPreviewState,
} from '../shared/preview-bridge.ts'
import { clippedBounds, restrictPreviewContents, restrictPreviewSession } from './preview-policy.ts'

type Scope = {
  session: Session
  popups: Set<BrowserWindow>
  notice: string | null
  permissionUrl: string | null
  /** The document this scope was given to run; served at `DOCUMENT_URL` in this scope's session only. */
  document: string | null
}
type Active = {
  id: string
  scope: string
  view: WebContentsView
  failure: string | null
  storage: Scope
  visible: boolean
}
type Open = Extract<WebPreviewCommand, { action: 'open' | 'run' }>

const HTML = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }

/** Why a page did not load, from Chromium's net error code: what the person can tell apart; the code itself is not theirs. */
export function loadFailure(code: number): string {
  if (code === -105) return '找不到这个网址'
  if (code === -106) return '这台电脑没有连上网络'
  if ([-7, -102, -109, -118].includes(code)) return '连不上这个网站'
  if (code <= -200 && code > -300) return '这个网站的证书不可信'
  return '这个网页没有打开'
}

export class WebPreviewWindow {
  private scopes = new Map<string, Scope>()
  private active: Active | undefined
  private release: () => void

  constructor(private window: BrowserWindow) {
    const contents = window.webContents
    const reset = () => this.reset()
    const hide = () => this.active?.view.setVisible(false)
    const show = () => {
      if (this.active) this.active.view.setVisible(this.active.visible && !window.isMinimized())
    }
    const navigate = (_event: unknown, _url: string, _inPlace: boolean, mainFrame: boolean) => {
      if (mainFrame) reset()
    }
    window.on('closed', reset)
    window.on('minimize', hide)
    window.on('restore', show)
    contents.on('render-process-gone', reset)
    contents.on('did-start-navigation', navigate)
    this.release = () => {
      window.off('closed', reset)
      window.off('minimize', hide)
      window.off('restore', show)
      contents.off('render-process-gone', reset)
      contents.off('did-start-navigation', navigate)
    }
  }

  private close(): void {
    const old = this.active
    if (!old) return
    this.active = undefined
    if (!this.window.isDestroyed()) this.window.contentView.removeChildView(old.view)
    for (const popup of old.storage.popups) popup.destroy()
    old.storage.popups.clear()
    if (!old.view.webContents.isDestroyed())
      old.view.webContents.close({ waitForBeforeUnload: false })
  }

  private erase(stored: Scope): void {
    void Promise.all([
      stored.session.clearStorageData(),
      stored.session.clearCache(),
      stored.session.clearAuthCache(),
    ]).catch(() => {})
  }

  private reset(): void {
    this.close()
    for (const stored of this.scopes.values()) {
      for (const popup of stored.popups) popup.destroy()
      this.erase(stored)
    }
    this.scopes.clear()
  }

  private storage(scope: string): Scope {
    let stored = this.scopes.get(scope)
    if (stored) {
      this.scopes.delete(scope)
      this.scopes.set(scope, stored)
      return stored
    }
    if (this.scopes.size >= 8) {
      const oldest = this.scopes.keys().next().value
      if (oldest !== undefined) {
        this.erase(this.scopes.get(oldest)!)
        this.scopes.delete(oldest)
      }
    }
    stored = {
      session: session.fromPartition(`omne-web-preview-${randomUUID()}`),
      popups: new Set(),
      notice: null,
      permissionUrl: null,
      document: null,
    }
    const entry = stored
    entry.session.protocol.handle(DOCUMENT_SCHEME, request =>
      request.url === DOCUMENT_URL && entry.document !== null
        ? new Response(entry.document, { headers: HTML })
        : new Response(null, { status: 404 }),
    )
    restrictPreviewSession(entry.session, true, (message, url) => {
      entry.notice = message
      entry.permissionUrl = webUrl(url) ?? null
    })
    this.scopes.set(scope, entry)
    return entry
  }

  private create(command: Open): Active {
    const storage = this.storage(command.scope)
    const view = new WebContentsView({
      webPreferences: {
        session: storage.session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        plugins: false,
        disableDialogs: true,
        devTools: false,
      },
    })
    restrictPreviewContents(view.webContents, storage.popups)
    const opened: Active = {
      id: command.id,
      scope: command.scope,
      view,
      failure: null,
      storage,
      visible: true,
    }
    view.webContents.on('destroyed', () => {
      if (this.active === opened) {
        this.active = undefined
        if (!this.window.isDestroyed()) this.window.contentView.removeChildView(view)
      }
    })
    view.webContents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
      if (mainFrame && code !== -3 && this.active === opened)
        opened.failure = `${loadFailure(code)}。可以刷新，或在系统浏览器打开。`
    })
    view.webContents.on('did-start-navigation', () => {
      opened.failure = null
      storage.notice = null
      storage.permissionUrl = null
    })
    view.webContents.on('render-process-gone', () => {
      opened.failure = '这个网页崩溃了。可以刷新，或在系统浏览器打开。'
    })
    this.window.contentView.addChildView(view)
    return opened
  }

  private open(command: Open): void {
    if (!this.active || this.active.id !== command.id || this.active.scope !== command.scope) {
      this.close()
      this.active = this.create(command)
    }
    this.active.view.setBounds(clippedBounds(command.bounds, this.window.getContentSize()))
    this.active.view.setVisible(!this.window.isMinimized())
    if (command.action === 'run') this.active.storage.document = command.html
    const url = command.action === 'run' ? DOCUMENT_URL : command.url
    void this.active.view.webContents.loadURL(url).catch(() => {})
  }

  private state(): WebPreviewState {
    if (!this.active || this.active.view.webContents.isDestroyed()) return { kind: 'unavailable' }
    const contents = this.active.view.webContents
    return {
      kind: 'ready',
      url: contents.getURL(),
      title: contents.getTitle(),
      loading: contents.isLoading(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      failure: this.active.failure,
      notice: this.active.storage.notice,
    }
  }

  apply(command: WebPreviewCommand): WebPreviewState {
    if (command.action === 'reset') {
      this.reset()
      return { kind: 'unavailable' }
    }
    if (command.action === 'open' || command.action === 'run') {
      this.open(command)
      return this.state()
    }
    if (!this.active || this.active.id !== command.id) return { kind: 'unavailable' }
    const contents = this.active.view.webContents
    switch (command.action) {
      case 'close':
        this.close()
        return { kind: 'unavailable' }
      case 'layout':
        this.active.view.setBounds(clippedBounds(command.bounds, this.window.getContentSize()))
        this.active.visible =
          command.visible && command.bounds.width > 0 && command.bounds.height > 0
        this.active.view.setVisible(this.active.visible && !this.window.isMinimized())
        break
      case 'navigate': {
        const selected = this.active
        void contents.loadURL(command.url).catch(() => {
          if (
            this.active === selected &&
            !contents.isDestroyed() &&
            !selected.failure &&
            !contents.isLoading()
          )
            selected.failure = '这个网页没有打开。可以刷新，或在系统浏览器打开。'
        })
        break
      }
      case 'back':
        if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack()
        break
      case 'forward':
        if (contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward()
        break
      case 'reload':
        contents.reload()
        break
      case 'external': {
        const url = this.active.storage.permissionUrl ?? webUrl(contents.getURL())
        if (url) void shell.openExternal(url).catch(() => {})
        break
      }
      case 'read':
        break
    }
    return this.state()
  }

  dispose(): void {
    this.reset()
    this.release()
  }
}
