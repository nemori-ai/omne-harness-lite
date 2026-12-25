import { expect, it, vi } from 'vitest'
import type { BrowserWindow, IpcMain } from 'electron'
vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  WebContentsView: vi.fn(),
  dialog: {},
  session: {},
  shell: {},
}))
import { installPreviewHost } from '../src/main/preview-host.ts'
import { MAX_PRINT_HTML_BYTES, PREVIEW_IPC } from '../src/shared/preview-bridge.ts'

it('answers a document too large to print, or named too long, with the limits, and opens nothing', async () => {
  const handlers = new Map<string, (event: unknown, raw: unknown) => unknown>()
  const ipc = {
    handle: (channel: string, answer: (event: unknown, raw: unknown) => unknown) =>
      void handlers.set(channel, answer),
    removeHandler: (channel: string) => void handlers.delete(channel),
  } as unknown as IpcMain
  const mainFrame = { url: 'omne-app://app/' }
  const webContents = { mainFrame }
  const window = { webContents, isDestroyed: () => false } as unknown as BrowserWindow
  const dispose = installPreviewHost(ipc, () => window)
  const print = (raw: unknown) =>
    handlers.get(PREVIEW_IPC.print)!({ sender: webContents, senderFrame: mainFrame }, raw)
  const refused = {
    kind: 'failed',
    reason: 'Invalid preview document (HTML limit: 8 MiB; display name limit: 200 characters)',
  }
  expect(await print({ html: 'a'.repeat(MAX_PRINT_HTML_BYTES + 1), displayName: 'a' })).toEqual(
    refused,
  )
  expect(await print({ html: '<p>a</p>', displayName: 'a'.repeat(201) })).toEqual(refused)
  dispose()
  expect(handlers.size).toBe(0)
})
