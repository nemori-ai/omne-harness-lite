import { contextBridge, ipcRenderer } from 'electron'
import { HOST_LIMITS, clip } from '@omne-harness/browser-host-local/host-protocol'
import { PAGE_CHANNEL, SEAL_CHANNEL } from './page-report.ts'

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
function inPage(held: (kind: Held, message?: unknown) => void): void {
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
  page.close = () => {}
  for (const name of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker'])
    if (name in page) page[name] = () => (held('chooser-refused'), aborted())
  if ('speechSynthesis' in page) window.speechSynthesis.speak = () => {}
  if ('HTMLVideoElement' in page)
    HTMLVideoElement.prototype.requestPictureInPicture = () =>
      Promise.reject(new DOMException('Picture-in-Picture is not allowed.', 'NotAllowedError'))
}

contextBridge.executeInMainWorld({ func: inPage, args: [hold] })
