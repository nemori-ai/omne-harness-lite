import { createHash, randomUUID, type Hash } from 'node:crypto'
import { open, rename, rm, type FileHandle } from 'node:fs/promises'
import { dialog, type BrowserWindow, type IpcMain } from 'electron'
import {
  SAVE_IPC,
  saveBegin,
  savedName,
  saveId,
  savePart,
  type SaveAnswer,
} from '../shared/save-bridge.ts'
import { isTrustedSender } from './visual-look.ts'

/** Where the person chose to put the file; null when they cancelled. */
export type ChooseTarget = (window: BrowserWindow, name: string) => Promise<string | null>

type Writing = {
  file: FileHandle | null
  readonly temp: string
  readonly target: string
  hash: Hash
}

const failed = (reason: string): SaveAnswer => ({ kind: 'failed', reason })
const reasonOf = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : error instanceof Error ? error.message : String(error)
}

const chooseByDialog: ChooseTarget = async (window, name) => {
  const chosen = await dialog.showSaveDialog(window, { title: '取回', defaultPath: name })
  return chosen.canceled || !chosen.filePath ? null : chosen.filePath
}

/** Writes a retrieved file into a draft beside the chosen place, with the digest of every byte; the
 * page moves it into place once that digest is the one delivered, or has it removed. */
export function installSaveHost(
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>,
  current: () => BrowserWindow | undefined,
  choose: ChooseTarget = chooseByDialog,
): () => void {
  const writes = new Map<string, Writing>()
  const trusted = (event: Parameters<Parameters<IpcMain['handle']>[1]>[0]) => {
    const window = current()
    return window !== undefined && isTrustedSender(event, window) ? window : undefined
  }
  const drop = async (id: string) => {
    const writing = writes.get(id)
    writes.delete(id)
    await writing?.file?.close().catch(() => undefined)
    if (writing !== undefined) await rm(writing.temp, { force: true })
  }
  ipc.handle(SAVE_IPC.begin, async (event, raw: unknown): Promise<SaveAnswer> => {
    const window = trusted(event)
    const input = saveBegin(raw)
    if (window === undefined || input === undefined) return failed('invalid request')
    const target = await choose(window, savedName(input.name))
    if (target === null) return { kind: 'cancelled' }
    const temp = `${target}.omne-part`
    try {
      const file = await open(temp, 'w')
      const id = randomUUID()
      writes.set(id, { file, temp, target, hash: createHash('sha256') })
      return { kind: 'begun', id }
    } catch (error) {
      return failed(reasonOf(error))
    }
  })
  ipc.handle(SAVE_IPC.write, async (event, raw: unknown, data: unknown): Promise<SaveAnswer> => {
    const id = saveId(raw)
    const writing = id === undefined ? undefined : writes.get(id)
    const part = savePart(data)
    if (trusted(event) === undefined || writing?.file == null || part === undefined)
      return failed('invalid request')
    try {
      await writing.file.write(part)
      writing.hash.update(part)
      return { kind: 'written' }
    } catch (error) {
      return failed(reasonOf(error))
    }
  })
  ipc.handle(SAVE_IPC.end, async (event, raw: unknown): Promise<SaveAnswer> => {
    const id = saveId(raw)
    const writing = id === undefined ? undefined : writes.get(id)
    if (trusted(event) === undefined || writing?.file == null) return failed('invalid request')
    try {
      await writing.file.sync()
      await writing.file.close()
      writing.file = null
      return { kind: 'ended', digest: `sha256:${writing.hash.digest('hex')}` }
    } catch (error) {
      return failed(reasonOf(error))
    }
  })
  ipc.handle(SAVE_IPC.keep, async (event, raw: unknown): Promise<SaveAnswer> => {
    const id = saveId(raw)
    const writing = id === undefined ? undefined : writes.get(id)
    if (trusted(event) === undefined || writing === undefined || writing.file !== null)
      return failed('invalid request')
    try {
      await rename(writing.temp, writing.target)
      writes.delete(id!)
      return { kind: 'done' }
    } catch (error) {
      return failed(reasonOf(error))
    }
  })
  ipc.handle(SAVE_IPC.discard, async (event, raw: unknown): Promise<SaveAnswer> => {
    const id = saveId(raw)
    if (trusted(event) === undefined || id === undefined) return failed('invalid request')
    try {
      await drop(id)
      return { kind: 'done' }
    } catch (error) {
      return failed(reasonOf(error))
    }
  })
  return () => {
    for (const id of writes.keys()) void drop(id).catch(() => undefined)
    for (const channel of Object.values(SAVE_IPC)) ipc.removeHandler(channel)
  }
}
