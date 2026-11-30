import type { BrowserWindow, IpcMain } from 'electron'
import {
  PREVIEW_IPC,
  previewCommand,
  printInput,
  type PrintPreviewResult,
  type WebPreviewState,
} from '../shared/preview-bridge.ts'
import { WebPreviewWindow } from './preview-browser.ts'
import { PreviewPrinter } from './preview-print.ts'
import { isTrustedSender } from './visual-look.ts'

export function installPreviewHost(
  ipc: IpcMain,
  current: () => BrowserWindow | undefined,
): () => void {
  let browser: WebPreviewWindow | undefined
  const printer = new PreviewPrinter()
  ipc.handle(PREVIEW_IPC.web, (event, raw: unknown): WebPreviewState => {
    const window = current()
    if (!window || !isTrustedSender(event, window)) return { kind: 'unavailable' }
    const command = previewCommand(raw)
    if (!command) return { kind: 'unavailable' }
    browser ??= new WebPreviewWindow(window)
    return browser.apply(command)
  })
  ipc.handle(PREVIEW_IPC.print, (event, raw: unknown): Promise<PrintPreviewResult> => {
    const window = current(),
      input = printInput(raw)
    if (!window || !isTrustedSender(event, window) || !input)
      return Promise.resolve({
        kind: 'failed',
        reason: 'Invalid preview document (HTML limit: 8 MiB; display name limit: 200 characters)',
      })
    return printer.print(window, input)
  })
  return () => {
    browser?.dispose()
    printer.dispose()
    ipc.removeHandler(PREVIEW_IPC.web)
    ipc.removeHandler(PREVIEW_IPC.print)
  }
}
