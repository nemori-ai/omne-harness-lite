import {
  BrowserWindow,
  WebContentsView,
  dialog,
  session,
  shell,
  type IpcMain,
  type Session,
  type WebContents,
} from 'electron'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import {
  PREVIEW_IPC,
  previewCommand,
  printInput,
  webUrl,
  type PreviewBounds,
  type PrintPreviewResult,
  type WebPreviewState,
} from '../shared/preview-bridge.ts'
import { isTrustedSender } from './visual-look.ts'

export function restrictPreviewSession(
  target: Session,
  network: boolean,
  notice: (message: string, url?: string) => void = () => {},
): void {
  target.setPermissionRequestHandler((contents, permission, callback) => {
    notice(`网页请求 ${permission} 权限。请在系统浏览器打开并授权。`, contents.getURL())
    callback(false)
  })
  target.setPermissionCheckHandler(() => false)
  target.setDevicePermissionHandler(() => false)
  target.setDisplayMediaRequestHandler((_request, callback) => {
    notice('屏幕共享请在系统浏览器中进行。')
    callback({})
  })
  target.on('will-download', (event, item) => {
    if (!network) event.preventDefault()
    else item.setSaveDialogOptions({ title: '保存网页下载', defaultPath: item.getFilename() })
  })
  target.webRequest.onBeforeRequest((details, callback) => {
    const protocol = new URL(details.url).protocol
    callback({
      cancel: !(network
        ? ['https:', 'http:', 'ws:', 'wss:', 'data:', 'blob:'].includes(protocol)
        : ['data:', 'blob:'].includes(protocol)),
    })
  })
}

export function restrictPreviewContents(
  contents: WebContents,
  popups = new Set<BrowserWindow>(),
): void {
  contents.setWindowOpenHandler(({ url }) => {
    if (!webUrl(url) || popups.size >= 4) return { action: 'deny' }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webSecurity: true,
          plugins: false,
          devTools: false,
        },
      },
    }
  })
  contents.on('did-create-window', child => {
    popups.add(child)
    child.once('closed', () => popups.delete(child))
    restrictPreviewContents(child.webContents, popups)
  })
  contents.on('will-attach-webview', event => event.preventDefault())
  contents.on('will-navigate', (event, url) => {
    if (!webUrl(url)) event.preventDefault()
  })
  contents.on('will-redirect', (event, url) => {
    if (!webUrl(url)) event.preventDefault()
  })
}

export function clippedBounds(bounds: PreviewBounds, size: readonly number[]): PreviewBounds {
  const width = Math.max(0, size[0] ?? 0),
    height = Math.max(0, size[1] ?? 0)
  const x = Math.max(0, Math.min(width, Math.round(bounds.x)))
  const y = Math.max(0, Math.min(height, Math.round(bounds.y)))
  return {
    x,
    y,
    width: Math.max(0, Math.min(width - x, Math.round(bounds.width))),
    height: Math.max(0, Math.min(height - y, Math.round(bounds.height))),
  }
}

export function printDocument(html: string): string {
  return (
    "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'\">" +
    '<style>body{font-family:system-ui,sans-serif;font-size:11pt;line-height:1.6;color:#171717;margin:0}h1,h2,h3{line-height:1.25;break-after:avoid}p,li{orphans:3;widows:3}table{border-collapse:collapse;width:100%;font-size:10pt;margin:1em 0}th,td{border:1px solid #aaa;padding:.4em .6em;text-align:left;vertical-align:top}thead{display:table-header-group}tr,figure,pre{break-inside:avoid}img,svg,canvas{max-width:100%;height:auto}figure{margin:1em 0}figcaption{font-size:9pt;color:#555}pre{white-space:pre-wrap;overflow-wrap:anywhere}a{color:inherit;text-decoration:underline}@page{margin:18mm}</style>' +
    html
  )
}

export function installPreviewHost(
  ipc: IpcMain,
  current: () => BrowserWindow | undefined,
): () => void {
  type Scope = {
    session: Session
    popups: Set<BrowserWindow>
    notice: string | null
    permissionUrl: string | null
  }
  const scopes = new Map<string, Scope>()
  let active:
    | {
        id: string
        scope: string
        view: WebContentsView
        window: BrowserWindow
        failure: string | null
        storage: Scope
        visible: boolean
      }
    | undefined
  let printing = false
  let printingWindow: BrowserWindow | undefined
  const close = (): void => {
    if (!active) return
    const old = active
    active = undefined
    if (!old.window.isDestroyed()) old.window.contentView.removeChildView(old.view)
    for (const popup of old.storage.popups) popup.destroy()
    old.storage.popups.clear()
    if (!old.view.webContents.isDestroyed())
      old.view.webContents.close({ waitForBeforeUnload: false })
  }
  const erase = (stored: Scope): void => {
    void Promise.all([
      stored.session.clearStorageData(),
      stored.session.clearCache(),
      stored.session.clearAuthCache(),
    ]).catch(() => {})
  }
  const reset = (): void => {
    close()
    for (const stored of scopes.values()) {
      for (const popup of stored.popups) popup.destroy()
      erase(stored)
    }
    scopes.clear()
  }
  const state = (): WebPreviewState => {
    if (!active || active.view.webContents.isDestroyed()) return { kind: 'unavailable' }
    const contents = active.view.webContents
    return {
      kind: 'ready',
      url: contents.getURL(),
      title: contents.getTitle(),
      loading: contents.isLoading(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      failure: active.failure,
      notice: active.storage.notice,
    }
  }
  ipc.handle(PREVIEW_IPC.web, (event, raw: unknown): WebPreviewState => {
    const window = current()
    if (!isTrustedSender(event, window) || !window) return { kind: 'unavailable' }
    const command = previewCommand(raw)
    if (!command) return { kind: 'unavailable' }
    if (command.action === 'reset') {
      reset()
      return { kind: 'unavailable' }
    }
    if (command.action === 'open') {
      if (!active || active.id !== command.id || active.scope !== command.scope) {
        close()
        let stored = scopes.get(command.scope)
        if (!stored) {
          if (scopes.size >= 8) {
            const oldest = scopes.keys().next().value
            if (oldest !== undefined) {
              const removed = scopes.get(oldest)!
              erase(removed)
              scopes.delete(oldest)
            }
          }
          stored = {
            session: session.fromPartition(`omne-web-preview-${randomUUID()}`),
            popups: new Set(),
            notice: null,
            permissionUrl: null,
          }
          const entry = stored
          restrictPreviewSession(entry.session, true, (message, url) => {
            entry.notice = message
            entry.permissionUrl = webUrl(url) ?? null
          })
          scopes.set(command.scope, entry)
        } else {
          scopes.delete(command.scope)
          scopes.set(command.scope, stored)
        }
        const isolated = stored.session
        const view = new WebContentsView({
          webPreferences: {
            session: isolated,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            webSecurity: true,
            plugins: false,
            disableDialogs: true,
            devTools: false,
          },
        })
        restrictPreviewContents(view.webContents, stored.popups)
        const opened = {
          id: command.id,
          scope: command.scope,
          view,
          window,
          failure: null as string | null,
          storage: stored,
          visible: true,
        }
        active = opened
        view.webContents.on('destroyed', () => {
          if (active === opened) {
            active = undefined
            if (!window.isDestroyed()) window.contentView.removeChildView(view)
          }
        })
        view.webContents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
          if (mainFrame && code !== -3 && active === opened)
            opened.failure = `网页载入失败（${code}）`
        })
        view.webContents.on('did-start-navigation', () => {
          opened.failure = null
          opened.storage.notice = null
          opened.storage.permissionUrl = null
        })
        view.webContents.on('render-process-gone', () => {
          opened.failure = '网页进程已停止'
        })
        window.contentView.addChildView(view)
      }
      active.view.setBounds(clippedBounds(command.bounds, window.getContentSize()))
      active.view.setVisible(window.isFocused() && !window.isMinimized())
      void active.view.webContents.loadURL(command.url).catch(() => {})
    } else {
      if (!active || active.id !== command.id) return { kind: 'unavailable' }
      const contents = active.view.webContents
      switch (command.action) {
        case 'close':
          close()
          return { kind: 'unavailable' }
        case 'layout':
          active.view.setBounds(clippedBounds(command.bounds, window.getContentSize()))
          active.visible = command.visible && command.bounds.width > 0 && command.bounds.height > 0
          active.view.setVisible(active.visible && window.isFocused() && !window.isMinimized())
          break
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
          const url = active.storage.permissionUrl ?? webUrl(contents.getURL())
          if (url) void shell.openExternal(url).catch(() => {})
          break
        }
        case 'read':
          break
      }
    }
    return state()
  })
  ipc.handle(PREVIEW_IPC.print, async (event, raw: unknown): Promise<PrintPreviewResult> => {
    const window = current(),
      input = printInput(raw)
    if (!window || !isTrustedSender(event, window) || !input)
      return {
        kind: 'failed',
        reason: 'Invalid preview document (HTML limit: 8 MiB; display name limit: 200 characters)',
      }
    if (printing) return { kind: 'failed', reason: 'A print operation is already open' }
    printing = true
    let printer: BrowserWindow | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const file = await dialog.showSaveDialog(window, {
        title: 'Save preview as PDF',
        defaultPath:
          ([...input.displayName]
            .map(char => (char.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(char) ? '_' : char))
            .join('')
            .replace(/\.pdf$/i, '') || 'report') + '.pdf',
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      })
      if (file.canceled || !file.filePath) return { kind: 'cancelled' }
      const isolated = session.fromPartition(`omne-print-preview-${randomUUID()}`)
      restrictPreviewSession(isolated, false)
      printer = new BrowserWindow({
        show: false,
        webPreferences: {
          session: isolated,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          javascript: false,
          webSecurity: true,
          plugins: false,
          devTools: false,
        },
      })
      printer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      printingWindow = printer
      const page = printer
      const pdf = await Promise.race([
        page
          .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(printDocument(input.html))}`)
          .then(() => page.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), 30_000)
        }),
      ])
      await writeFile(file.filePath, pdf)
      return { kind: 'saved', path: file.filePath }
    } catch {
      return { kind: 'failed', reason: 'Could not save preview as PDF' }
    } finally {
      if (timer) clearTimeout(timer)
      printer?.destroy()
      printingWindow = undefined
      printing = false
    }
  })
  const window = current()
  window?.on('closed', reset)
  window?.on('blur', () => active?.view.setVisible(false))
  window?.on('focus', () => {
    if (active) active.view.setVisible(active.visible && !window?.isMinimized())
  })
  window?.on('restore', () => {
    if (active) active.view.setVisible(active.visible && window?.isFocused() === true)
  })
  window?.on('minimize', () => active?.view.setVisible(false))
  window?.webContents.on('render-process-gone', reset)
  window?.webContents.on('did-start-navigation', (_event, _url, _inPlace, mainFrame) => {
    if (mainFrame) reset()
  })
  return () => {
    reset()
    printingWindow?.destroy()
    ipc.removeHandler(PREVIEW_IPC.web)
    ipc.removeHandler(PREVIEW_IPC.print)
  }
}
