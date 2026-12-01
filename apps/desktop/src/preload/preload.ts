import { PREVIEW_IPC } from '../shared/preview-bridge.ts'
import { contextBridge, ipcRenderer } from 'electron'
import {
  CONNECTION_IPC,
  VISUAL_IPC,
  type ConnectionGivenUp,
  type OmneDesktopBridge,
  type VisualMirrorSnapshot,
} from '../shared/desktop-bridge.ts'

// Sandboxed: bundled as one CommonJS file, with only Electron required at runtime.
if (process.isMainFrame) installDesktopBridge()

function installDesktopBridge(): void {
  let seed: VisualMirrorSnapshot | null = null
  try {
    seed = readVisual()
  } catch {
    // A live read can recover after document start.
  }
  const bridge: OmneDesktopBridge = {
    async webPreview(command) {
      try {
        return await ipcRenderer.invoke(PREVIEW_IPC.web, command)
      } catch {
        return { kind: 'unavailable' }
      }
    },
    async printPreview(input) {
      try {
        return await ipcRenderer.invoke(PREVIEW_IPC.print, input)
      } catch {
        return { kind: 'failed', reason: 'Printing is unavailable' }
      }
    },
    connection: givenUp(),
    visual: {
      seed,
      read: readVisual,
      async push(raw) {
        try {
          const result: unknown = await ipcRenderer.invoke(VISUAL_IPC.push, raw)
          return result === 'ok' || result === 'failed' ? result : 'unavailable'
        } catch {
          return 'unavailable'
        }
      },
    },
  }
  contextBridge.exposeInMainWorld('omneDesktop', bridge)
}

function givenUp(): ConnectionGivenUp {
  let held = false
  let asked = false
  const listeners = new Set<() => void>()
  const tell = (value: unknown): void => {
    if ((value === true) === held) return
    held = value === true
    for (const listener of Array.from(listeners)) listener()
  }
  ipcRenderer.on(CONNECTION_IPC.changed, (_event, value: unknown) => tell(value))
  return {
    current: () => held,
    subscribe(listener) {
      listeners.add(listener)
      if (!asked) {
        asked = true
        void ipcRenderer.invoke(CONNECTION_IPC.read).then(tell, () => undefined)
      }
      return () => void listeners.delete(listener)
    },
  }
}

function readVisual(): VisualMirrorSnapshot {
  const value: unknown = ipcRenderer.sendSync(VISUAL_IPC.read)
  if (
    typeof value !== 'object' ||
    !value ||
    !('record' in value) ||
    (value.record !== null && typeof value.record !== 'string') ||
    !('pending' in value) ||
    typeof value.pending !== 'boolean'
  )
    throw new Error('visual mirror unavailable')
  return { record: value.record, pending: value.pending }
}
