import { join } from 'node:path'
import { Menu, app, ipcMain } from 'electron'
import {
  HOST_DATA_SWITCH,
  HOST_EXIT,
  HOST_PROTOCOL,
  type HostMessage,
  type HostTrip,
} from '@omne-harness/browser-host-local/host-protocol'
import { respond, type HostPhase } from './control.ts'
import {
  PAGE_CHANNEL,
  POPUP_CHANNEL,
  SEAL_CHANNEL,
  STORAGE_SEED_CHANNEL,
  STORAGE_SNAPSHOT_CHANNEL,
  readRendererReport,
} from './page-report.ts'
import { APP_SEAL, HOST_SWITCHES, browserUserAgent, type Report } from './seal.ts'
import { refusalAtStart } from './start.ts'
import { WindowTabs } from './tabs.ts'

// Electron shows a dialog for an exception nobody caught; the host ends without one.
process.on('uncaughtException', () => app.exit(HOST_EXIT.failed))

const refusal = refusalAtStart({
  hasSwitch: name => app.commandLine.hasSwitch(name),
  switchValue: name => app.commandLine.getSwitchValue(name),
  channel: typeof process.send === 'function',
})
if (refusal !== undefined) process.exit(HOST_EXIT[refusal])

app.setPath('userData', app.commandLine.getSwitchValue(HOST_DATA_SWITCH))
for (const [name, value] of HOST_SWITCHES) app.commandLine.appendSwitch(name, value)

/** Messages to the starting process; once its channel is gone there is nobody left to tell. */
function send(message: HostMessage, sent?: () => void): void {
  try {
    process.send?.(message, undefined, undefined, () => sent?.())
  } catch {
    sent?.()
  }
}

let phase: HostPhase = 'starting'
let tripped = false
const tabs = new WindowTabs(join(import.meta.dirname, 'preload.cjs'), {
  report,
  hidden: target => send({ event: 'window', target }),
  cookies: identity => send({ event: 'cookies', identity }),
  storage: identity => send({ event: 'storage', identity }),
})
function report(...[contents, happened]: Parameters<Report>): void {
  const target = tabs.targetOf(contents)
  if (target !== undefined) send({ event: 'page', target, happened })
}

/** The seat was touched: say which, then end, so nothing more of this process reaches the person. */
function trip(which: HostTrip): void {
  if (tripped) return
  tripped = true
  phase = 'exiting'
  const end = () => app.exit(HOST_EXIT.tripped)
  setTimeout(end, 500)
  send({ event: 'trip', which }, end)
}

const triedProxyAuth = new Set<number>()

function handleLogin(
  event: Electron.Event,
  details: { readonly id?: number },
  authInfo: { readonly isProxy: boolean },
  callback: (username?: string, password?: string) => void,
): void {
  event.preventDefault()
  const auth = authInfo.isProxy ? tabs.proxyCredentials() : null
  const reqId = details.id
  if (auth === null || (reqId !== undefined && triedProxyAuth.has(reqId))) {
    callback()
    return
  }
  if (reqId !== undefined) {
    if (triedProxyAuth.size > 4096) triedProxyAuth.clear()
    triedProxyAuth.add(reqId)
  }
  callback(auth.username, auth.password)
}

async function handleMessage(raw: unknown): Promise<void> {
  const reply = await respond(phase, raw, tabs, command => {
    if (command.do === 'proxy') triedProxyAuth.clear()
  })
  if (reply !== undefined) send(reply)
}

process.on('disconnect', () => app.exit(HOST_EXIT.disconnected))
process.on('message', raw => void handleMessage(raw))

for (const seal of APP_SEAL) seal(app)
app.on('login', (event, _contents, details, authInfo, callback) =>
  handleLogin(event, details as { readonly id?: number }, authInfo, callback),
)
// A window the person asked for touches no seat; any other window shown, or the host made active without one, does.
app.on('did-become-active', () => {
  if (!tabs.anyShownOnCommand()) trip('became-active')
})
app.on('browser-window-created', (_event, window) =>
  window.on('show', () => {
    if (!tabs.shownOnCommand(window)) trip('window-shown')
  }),
)
app.on('window-all-closed', () => {})
app.on('before-quit', () => {
  phase = 'exiting'
})
ipcMain.on(POPUP_CHANNEL, event => {
  event.returnValue = tabs.isPopup(event.sender)
})
ipcMain.on(SEAL_CHANNEL, event => {
  event.returnValue = tabs.pasteboardSealed(event.sender)
})
ipcMain.on(STORAGE_SEED_CHANNEL, (event, origin) => {
  event.returnValue = tabs.storageSeed(event.sender, origin)
})
ipcMain.on(STORAGE_SNAPSHOT_CHANNEL, (event, value) => {
  tabs.heardStorage(event.sender, value)
})
ipcMain.on(PAGE_CHANNEL, (event, value) => {
  const happened = readRendererReport(value)
  if (happened !== undefined) report(event.sender, happened)
})

// The ready event waits for this module to finish evaluating, so it is not awaited at the top.
void app.whenReady().then(() => {
  app.userAgentFallback = browserUserAgent(app.userAgentFallback)
  Menu.setApplicationMenu(null)
  if (phase === 'starting') phase = 'ready'
  send({ event: 'ready', protocol: HOST_PROTOCOL })
})
