import { realpath } from 'node:fs/promises'
import { dialog, type BrowserWindow, type IpcMain } from 'electron'
import { PLACE_IPC } from '../shared/place-bridge.ts'
import { isTrustedSender } from './visual-look.ts'

export type ChooseDirectory = (window: BrowserWindow) => Promise<string | null>

const chooseByDialog: ChooseDirectory = async window => {
  const chosen = await dialog.showOpenDialog(window, {
    title: '选一个目录',
    properties: ['openDirectory', 'createDirectory'],
  })
  return chosen.canceled ? null : (chosen.filePaths[0] ?? null)
}

/** Answers the page where the directory a person chose is, by its real path: the server takes no other. */
export function installPlaceHost(
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>,
  current: () => BrowserWindow | undefined,
  choose: ChooseDirectory = chooseByDialog,
): () => void {
  ipc.handle(PLACE_IPC.pickDirectory, async (event): Promise<string | null> => {
    const window = current()
    if (window === undefined || !isTrustedSender(event, window)) return null
    const chosen = await choose(window)
    return chosen === null ? null : realpath(chosen).catch(() => chosen)
  })
  return () => ipc.removeHandler(PLACE_IPC.pickDirectory)
}
