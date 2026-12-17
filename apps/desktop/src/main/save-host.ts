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

const INVALID: SaveAnswer = { kind: 'failed', reason: 'invalid request' }
const reasonOf = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : error instanceof Error ? error.message : String(error)
}

/** The answer of one step, or the failure it threw, by its code when it has one (such as ENOSPC). */
const answered = (work: () => Promise<SaveAnswer>): Promise<SaveAnswer> =>
  work().catch((error: unknown) => ({ kind: 'failed', reason: reasonOf(error) }))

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
  const writingOf = (raw: unknown) => {
    const id = saveId(raw)
    return id === undefined ? undefined : writes.get(id)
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
    if (window === undefined || input === undefined) return INVALID
    const target = await choose(window, savedName(input.name))
    if (target === null) return { kind: 'cancelled' }
    const temp = `${target}.omne-part`
    return answered(async () => {
      const id = randomUUID()
      writes.set(id, { file: await open(temp, 'w'), temp, target, hash: createHash('sha256') })
      return { kind: 'begun', id }
    })
  })
  ipc.handle(SAVE_IPC.write, (event, raw: unknown, data: unknown): Promise<SaveAnswer> => {
    const writing = writingOf(raw)
    const part = savePart(data)
    const file = writing?.file
    if (trusted(event) === undefined || writing === undefined || !file || part === undefined)
      return Promise.resolve(INVALID)
    return answered(async () => {
      await file.write(part)
      writing.hash.update(part)
      return { kind: 'written' }
    })
  })
  ipc.handle(SAVE_IPC.end, (event, raw: unknown): Promise<SaveAnswer> => {
    const writing = writingOf(raw)
    const file = writing?.file
    if (trusted(event) === undefined || writing === undefined || !file)
      return Promise.resolve(INVALID)
    return answered(async () => {
      await file.sync()
      await file.close()
      writing.file = null
      return { kind: 'ended', digest: `sha256:${writing.hash.digest('hex')}` }
    })
  })
  ipc.handle(SAVE_IPC.keep, (event, raw: unknown): Promise<SaveAnswer> => {
    const writing = writingOf(raw)
    if (trusted(event) === undefined || writing === undefined || writing.file !== null)
      return Promise.resolve(INVALID)
    return answered(async () => {
      await rename(writing.temp, writing.target)
      writes.delete(saveId(raw)!)
      return { kind: 'done' }
    })
  })
  ipc.handle(SAVE_IPC.discard, (event, raw: unknown): Promise<SaveAnswer> => {
    const id = saveId(raw)
    if (trusted(event) === undefined || id === undefined) return Promise.resolve(INVALID)
    return answered(async () => {
      await drop(id)
      return { kind: 'done' }
    })
  })
  return () => {
    for (const id of writes.keys()) void drop(id).catch(() => undefined)
    for (const channel of Object.values(SAVE_IPC)) ipc.removeHandler(channel)
  }
}
