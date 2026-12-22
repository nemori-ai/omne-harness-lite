import { contextBridge, ipcRenderer } from 'electron'
import { HOST_LIMITS, clip } from '@omne-harness/browser-host-local/host-protocol'
import {
  PAGE_CHANNEL,
  POPUP_CHANNEL,
  SEAL_CHANNEL,
  STORAGE_SEED_CHANNEL,
  STORAGE_SNAPSHOT_CHANNEL,
  type StorageSnapshot,
} from './page-report.ts'

type Held = 'dialog-closed' | 'chooser-refused' | 'copy-refused'

function hold(kind: Held, message?: unknown): void {
  ipcRenderer.send(
    PAGE_CHANNEL,
    kind === 'dialog-closed'
      ? { kind, message: clip(String(message ?? ''), HOST_LIMITS.message) }
      : { kind },
  )
}

// Sealed unless the host says the person has this window: each frame asks once as it starts, then hears each change.
let sealed = ipcRenderer.sendSync(SEAL_CHANNEL) !== false
ipcRenderer.on(SEAL_CHANNEL, (_event, value) => {
  sealed = value !== false
})

const web = /^https?:\/\//u.test(location.origin)

function fillStorage(seed: Record<string, string>): void {
  if (!web) return
  try {
    for (const [key, value] of Object.entries(seed))
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value)
  } catch {}
}

function snapshot(): StorageSnapshot | undefined {
  if (!web) return undefined
  try {
    const items: Record<string, string> = {}
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index)
      if (key === null) continue
      const value = localStorage.getItem(key)
      if (value !== null) items[key] = value
    }
    return { origin: location.origin, items }
  } catch {
    return undefined
  }
}

fillStorage(ipcRenderer.sendSync(STORAGE_SEED_CHANNEL, location.origin) as Record<string, string>)
ipcRenderer.on(STORAGE_SEED_CHANNEL, (_event, seed: unknown) => {
  if (typeof seed === 'object' && seed !== null) fillStorage(seed as Record<string, string>)
})
const reportStorage = () => {
  const now = snapshot()
  if (now !== undefined) ipcRenderer.send(STORAGE_SNAPSHOT_CHANNEL, now)
}
window.addEventListener('pagehide', reportStorage)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') reportStorage()
})

// While sealed, the person's pasteboard is neither written nor read: the page's own listeners never see these events.
for (const type of ['copy', 'cut', 'paste'] as const)
  window.addEventListener(
    type,
    event => {
      if (!sealed) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (type !== 'paste') hold('copy-refused')
    },
    true,
  )

/** Runs in the page's own world, serialized: it may use nothing but its argument and the page's globals. */
function inPage(held: (kind: Held, message?: unknown) => void, popup: boolean): void {
  const page = window as unknown as Record<string, unknown>
  const aborted = () =>
    Promise.reject(new DOMException('The user aborted a request.', 'AbortError'))
  try {
    if (navigator.webdriver === true) {
      Object.defineProperty(Navigator.prototype, 'webdriver', {
        get: () => false,
        configurable: true,
      })
    }
  } catch {
    // Keep going if the environment locked Navigator.prototype.
  }
  page.alert = (message?: unknown) => held('dialog-closed', message)
  page.confirm = (message?: unknown) => (held('dialog-closed', message), false)
  page.prompt = (message?: unknown) => (held('dialog-closed', message), null)
  page.print = () => {}
  if (!popup) page.close = () => {}
  for (const name of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker'])
    if (name in page) page[name] = () => (held('chooser-refused'), aborted())
  if ('speechSynthesis' in page) window.speechSynthesis.speak = () => {}
  if ('HTMLVideoElement' in page)
    HTMLVideoElement.prototype.requestPictureInPicture = () =>
      Promise.reject(new DOMException('Picture-in-Picture is not allowed.', 'NotAllowedError'))
}

contextBridge.executeInMainWorld({
  func: inPage,
  args: [hold, ipcRenderer.sendSync(POPUP_CHANNEL) === true],
})
