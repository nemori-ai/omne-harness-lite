import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SAVE_IPC, type SaveAnswer } from '../src/shared/save-bridge.ts'
import { bridgeSaveFile } from '../src/page/save-file.ts'

vi.mock('electron', () => ({ dialog: { showSaveDialog: vi.fn() } }))
const { installSaveHost } = await import('../src/main/save-host.ts')

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function host(chosen: (name: string) => string | null) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'omne-save-')))
  dirs.push(dir)
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
  const ipc = {
    handle: (
      channel: string,
      handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
    ) => void handlers.set(channel, handler),
    removeHandler: (channel: string) => void handlers.delete(channel),
  }
  const mainFrame = { url: 'omne-app://app/' }
  const webContents = { mainFrame }
  const window = { isDestroyed: () => false, webContents } as unknown as BrowserWindow
  const asked: string[] = []
  const stop = installSaveHost(
    ipc,
    () => window,
    async (_window, name) => {
      asked.push(name)
      const leaf = chosen(name)
      return leaf === null ? null : join(dir, leaf)
    },
  )
  const trusted = { sender: webContents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent
  const call = (channel: string, ...args: unknown[]) =>
    handlers.get(channel)!(trusted, ...args) as Promise<SaveAnswer>
  const bridge = {
    begin: (input: { name: string; bytes: number }) => call(SAVE_IPC.begin, input),
    write: (id: string, part: Uint8Array) => call(SAVE_IPC.write, id, part),
    end: (id: string) => call(SAVE_IPC.end, id),
    keep: (id: string) => call(SAVE_IPC.keep, id),
    discard: (id: string) => call(SAVE_IPC.discard, id),
  }
  const strange = { sender: {}, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent
  return { dir, handlers, bridge, asked, stop, strange, files: () => readdir(dir) }
}
const readdir = (dir: string) => readdirSync(dir).toSorted()

describe('the main process writes a retrieved file page by page (C8)', () => {
  it('writes a draft beside the chosen place, gives the digest of every byte, and moves it into place when kept', async () => {
    const h = host(name => name)
    const save = await bridgeSaveFile(h.bridge)({
      name: 'a/b:film.mp4',
      mediaType: 'video/mp4',
      bytes: 7,
    })
    expect(h.asked).toEqual(['a_b_film.mp4'])
    await save!.write(new Uint8Array([1, 2, 3]))
    await save!.write(new Uint8Array([4, 5, 6, 7]))
    expect(h.files()).toEqual(['a_b_film.mp4.omne-part'])
    const digest = `sha256:${createHash('sha256')
      .update(new Uint8Array([1, 2, 3, 4, 5, 6, 7]))
      .digest('hex')}`
    expect(await save!.digest()).toBe(digest)
    await save!.keep()
    expect(h.files()).toEqual(['a_b_film.mp4'])
    expect([...readFileSync(join(h.dir, 'a_b_film.mp4'))]).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('removes the draft when the page discards it, and leaves nothing when the person cancels', async () => {
    const h = host(name => name)
    const save = await bridgeSaveFile(h.bridge)({
      name: 'film.mp4',
      mediaType: 'video/mp4',
      bytes: 3,
    })
    await save!.write(new Uint8Array([1, 2, 3]))
    await save!.discard()
    expect(h.files()).toEqual([])
    const cancelled = host(() => null)
    expect(
      await bridgeSaveFile(cancelled.bridge)({ name: 'x', mediaType: 'a/b', bytes: 1 }),
    ).toBeNull()
    expect(cancelled.files()).toEqual([])
  })

  it('refuses another sender, an unknown write and a part larger than a write carries', async () => {
    const h = host(name => name)
    const begun = (await h.bridge.begin({ name: 'f', bytes: 1 })) as { kind: 'begun'; id: string }
    const refused = { kind: 'failed', reason: 'invalid request' }
    expect(await h.handlers.get(SAVE_IPC.write)!(h.strange, begun.id, new Uint8Array(1))).toEqual(
      refused,
    )
    expect(await h.bridge.write('00000000-0000-0000-0000-000000000000', new Uint8Array(1))).toEqual(
      refused,
    )
    expect(await h.bridge.write(begun.id, new Uint8Array(4 * 1024 * 1024 + 1))).toEqual(refused)
    expect(await h.bridge.keep(begun.id)).toEqual(refused)
    await expect(
      bridgeSaveFile({ ...h.bridge, begin: async () => refused as SaveAnswer })({
        name: 'f',
        mediaType: 'a/b',
        bytes: 1,
      }),
    ).rejects.toThrow('invalid request')
  })

  it('removes every draft still open when the window goes', async () => {
    const h = host(name => name)
    const save = await bridgeSaveFile(h.bridge)({
      name: 'film.mp4',
      mediaType: 'video/mp4',
      bytes: 3,
    })
    await save!.write(new Uint8Array([1, 2, 3]))
    h.stop()
    await new Promise(done => setTimeout(done, 50))
    expect(existsSync(join(h.dir, 'film.mp4.omne-part'))).toBe(false)
    expect(h.handlers.size).toBe(0)
  })
})

describe('the steps that fail write their reason, and leave no draft (C8)', () => {
  it('a place that cannot be written: begin answers why; a draft already ended or kept is not written again', async () => {
    const h = host(name => `missing/${name}`)
    expect(await h.bridge.begin({ name: 'film.mp4', bytes: 3 })).toEqual({
      kind: 'failed',
      reason: 'ENOENT',
    })
    const ok = host(name => name)
    const begun = (await ok.bridge.begin({ name: 'f.bin', bytes: 1 })) as {
      kind: 'begun'
      id: string
    }
    expect(await ok.bridge.end(begun.id)).toMatchObject({ kind: 'ended' })
    const refused = { kind: 'failed', reason: 'invalid request' }
    expect(await ok.bridge.write(begun.id, new Uint8Array(1))).toEqual(refused)
    expect(await ok.bridge.end(begun.id)).toEqual(refused)
    rmSync(join(ok.dir, 'f.bin.omne-part'))
    expect(await ok.bridge.keep(begun.id)).toEqual({ kind: 'failed', reason: 'ENOENT' })
    expect(await ok.bridge.discard(begun.id)).toEqual({ kind: 'done' })
    expect(ok.files()).toEqual([])
  })
})
