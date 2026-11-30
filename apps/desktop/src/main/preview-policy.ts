import type { BrowserWindow, Session, WebContents } from 'electron'
import { webUrl, type PreviewBounds } from '../shared/preview-bridge.ts'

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
