import { BrowserWindow, dialog, session } from 'electron'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import type { PrintPreviewInput, PrintPreviewResult } from '../shared/preview-bridge.ts'
import { restrictPreviewSession } from './preview-policy.ts'

export function printDocument(html: string, name: string): string {
  const title = name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return (
    "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'\">" +
    `<title>${title}</title>` +
    '<style>body{font-family:system-ui,sans-serif;font-size:11pt;line-height:1.6;color:#171717;margin:0}h1,h2,h3{line-height:1.25;break-after:avoid}p,li{orphans:3;widows:3}table{border-collapse:collapse;width:100%;font-size:10pt;margin:1em 0}th,td{border:1px solid #aaa;padding:.4em .6em;text-align:left;vertical-align:top}thead{display:table-header-group}tr,figure,pre{break-inside:avoid}img,svg,canvas{max-width:100%;height:auto}figure{margin:1em 0}figcaption{font-size:9pt;color:#555}pre{white-space:pre-wrap;overflow-wrap:anywhere}a{color:inherit;text-decoration:underline}@page{margin:18mm}</style>' +
    html
  )
}

export class PreviewPrinter {
  private printing = false
  private window: BrowserWindow | undefined
  async print(window: BrowserWindow, input: PrintPreviewInput): Promise<PrintPreviewResult> {
    if (this.printing) return { kind: 'failed', reason: 'A print operation is already open' }
    this.printing = true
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
      this.window = printer
      const page = printer
      const pdf = await Promise.race([
        page
          .loadURL(
            `data:text/html;charset=utf-8,${encodeURIComponent(printDocument(input.html, input.displayName))}`,
          )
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
      this.window = undefined
      this.printing = false
    }
  }
  dispose(): void {
    this.window?.destroy()
  }
}
