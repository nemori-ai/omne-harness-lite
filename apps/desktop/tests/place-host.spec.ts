import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PLACE_IPC, runsHere } from '../src/shared/place-bridge.ts'

vi.mock('electron', () => ({ dialog: { showOpenDialog: vi.fn() } }))
const { installPlaceHost } = await import('../src/main/place-host.ts')

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function host(choose: () => Promise<string | null>) {
  const handlers = new Map<string, (event: IpcMainInvokeEvent) => unknown>()
  const mainFrame = { url: 'omne-app://app/' }
  const webContents = { mainFrame }
  const window = { isDestroyed: () => false, webContents } as unknown as BrowserWindow
  const asked = vi.fn(choose)
  const stop = installPlaceHost(
    {
      handle: (channel, handler) => void handlers.set(channel, handler),
      removeHandler: channel => void handlers.delete(channel),
    },
    () => window,
    asked,
  )
  const pick = (sender: unknown = webContents) =>
    handlers.get(PLACE_IPC.pickDirectory)!({
      sender,
      senderFrame: mainFrame,
    } as unknown as IpcMainInvokeEvent)
  return { handlers, pick, asked, stop }
}

describe('the main process lets a person choose a directory', () => {
  it('answers its real path, through any link on the way', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'omne-place-')))
    dirs.push(root)
    mkdirSync(join(root, 'project'))
    symlinkSync(join(root, 'project'), join(root, 'link'))
    expect(await host(async () => join(root, 'link')).pick()).toBe(join(root, 'project'))
    expect(await host(async () => join(root, 'gone')).pick()).toBe(join(root, 'gone'))
  })

  it('answers none when none was chosen, and asks nobody for a sender that is not the main window', async () => {
    expect(await host(async () => null).pick()).toBeNull()
    const strange = host(async () => '/srv/app')
    expect(await strange.pick({})).toBeNull()
    expect(strange.asked).not.toHaveBeenCalled()
    strange.stop()
    expect(strange.handlers.size).toBe(0)
  })
})

it.each([
  ['http://127.0.0.1:8787', true],
  ['http://localhost:8787', true],
  ['http://[::1]:8787', true],
  ['https://omne.example.com', false],
  ['http://127.0.0.1.example.com', false],
  ['http://10.0.0.4:8787', false],
  ['nonsense', false],
])('the server at %s runs on this machine: %s', (server, here) => {
  expect(runsHere(server)).toBe(here)
})
