import { BrowserWindow, session as sessions, type Session, type WebContents } from 'electron'
import type { HostTabs, SeatReading } from './control.ts'
import { SESSION_SEAL, TAB_SEAL, tabWindow, type Report } from './seal.ts'

/** An in-memory partition per identity; the prefix keeps any identity from naming a persistent one. */
export const partitionOf = (identity: string): string => `omne:${identity}`

type Tab = { readonly window: BrowserWindow; readonly identity: string }

/** The host's own debugger session on a tab keeps file choosers intercepted, whatever the driver does. */
async function watchChooser(contents: WebContents, report: Report): Promise<string> {
  contents.debugger.attach('1.3')
  contents.debugger.on('message', (_event, method) => {
    if (method === 'Page.fileChooserOpened') report(contents, { kind: 'chooser-refused' })
  })
  await contents.debugger.sendCommand('Page.enable')
  await contents.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true })
  const { targetInfo } = (await contents.debugger.sendCommand('Target.getTargetInfo')) as {
    targetInfo: { targetId: string }
  }
  return targetInfo.targetId
}

export class WindowTabs implements HostTabs {
  readonly #preload: string
  readonly #report: Report
  readonly #byTarget = new Map<string, Tab>()
  readonly #targets = new WeakMap<WebContents, string>()
  readonly #sealed = new WeakSet<Session>()

  constructor(preload: string, report: Report) {
    this.#preload = preload
    this.#report = report
  }

  targetOf(contents: WebContents | null | undefined): string | undefined {
    return contents === null || contents === undefined ? undefined : this.#targets.get(contents)
  }

  #session(identity: string): Session {
    const session = sessions.fromPartition(partitionOf(identity))
    if (!this.#sealed.has(session)) {
      for (const seal of SESSION_SEAL) seal(session, this.#report)
      this.#sealed.add(session)
    }
    return session
  }

  async open(identity: string): Promise<string> {
    const window = new BrowserWindow(tabWindow(this.#session(identity), this.#preload))
    const contents = window.webContents
    try {
      for (const seal of TAB_SEAL) seal(contents, this.#report)
      await window.loadURL('about:blank')
      const target = await watchChooser(contents, this.#report)
      this.#targets.set(contents, target)
      this.#byTarget.set(target, { window, identity })
      window.once('closed', () => this.#byTarget.delete(target))
      return target
    } catch (failure) {
      window.destroy()
      throw failure
    }
  }

  close(target: string): void {
    const tab = this.#byTarget.get(target)
    this.#byTarget.delete(target)
    if (tab !== undefined && !tab.window.isDestroyed()) tab.window.destroy()
  }

  async forget(identity: string): Promise<void> {
    for (const [target, tab] of this.#byTarget) if (tab.identity === identity) this.close(target)
    const session = sessions.fromPartition(partitionOf(identity))
    await session.clearStorageData()
    await session.clearCache()
    await session.clearAuthCache()
  }

  seat(): SeatReading {
    const windows = BrowserWindow.getAllWindows()
    return {
      visible: windows.filter(window => window.isVisible()).length,
      unmuted: windows.filter(window => !window.webContents.isAudioMuted()).length,
    }
  }
}
