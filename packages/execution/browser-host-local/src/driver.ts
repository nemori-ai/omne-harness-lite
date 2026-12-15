import type { BrowserDriver, DriverPage, ScopeKey } from '@omne-harness/browser'
import type { PageEvent } from '@omne-harness/execution-environment-contract'
import puppeteer, { type Browser, type CDPSession, type Target } from 'puppeteer-core'
import type { HostProcess } from './host-process.ts'
import { type AroundAction, NAVIGATION_MS, PuppeteerPage } from './page.ts'

export const FIND_PAGE_MS = 10_000

async function targetIdOf(session: CDPSession): Promise<string> {
  const { targetInfo } = await session.send('Target.getTargetInfo')
  return targetInfo.targetId
}

/** The driver of one host: pages are found by the target the host names, never by order or address. */
export class HostDriver implements BrowserDriver {
  readonly ended: Promise<void>
  readonly #host: HostProcess
  readonly #browser: Browser
  readonly #around: AroundAction
  readonly #known = new WeakSet<Target>()
  readonly #pages = new Map<string, PuppeteerPage>()

  private constructor(host: HostProcess, browser: Browser, around: AroundAction) {
    this.#host = host
    this.#browser = browser
    this.#around = around
    this.ended = host.ended.then(() => {})
  }

  static async connect(host: HostProcess, around: AroundAction): Promise<HostDriver> {
    const browser = await puppeteer.connect({
      transport: host.transport(),
      defaultViewport: null,
      protocolTimeout: NAVIGATION_MS * 2,
    })
    return new HostDriver(host, browser, around)
  }

  /** What the host saw a page do, handed to that page. */
  heard(target: string, happened: PageEvent): void {
    this.#pages.get(target)?.heard(happened)
  }

  async open(identity: ScopeKey): Promise<DriverPage> {
    const opened = await this.#host.ask({ do: 'open', identity })
    if (opened === undefined || typeof opened === 'string' || opened.to !== 'open')
      throw new Error(`the host did not open a page: ${String(opened)}`)
    const { page, raw } = await this.#find(opened.target)
    await raw.send('Page.enable')
    await raw.send('DOM.enable')
    await raw.send('Accessibility.enable')
    await raw.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    const tab = new PuppeteerPage(page, raw, this.#around, async () => {
      this.#pages.delete(opened.target)
      await this.#host.ask({ do: 'close', target: opened.target })
    })
    this.#pages.set(opened.target, tab)
    return tab
  }

  async #find(target: string) {
    const deadline =
      /* wall-clock: operation-timing -- How long to look for the page the host just opened. */ Date.now() +
      FIND_PAGE_MS
    while (/* wall-clock: operation-timing -- the same wait. */ Date.now() < deadline) {
      for (const each of this.#browser.targets()) {
        if (each.type() !== 'page' || this.#known.has(each)) continue
        const raw = await each.createCDPSession()
        if ((await targetIdOf(raw)) === target) {
          this.#known.add(each)
          const page = await each.page()
          if (page !== null) return { page, raw }
        }
        await raw.detach()
      }
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    throw new Error(`the page the host opened (${target}) did not reach the driver`)
  }

  async forget(identity: ScopeKey): Promise<void> {
    await this.#host.ask({ do: 'forget', identity })
  }

  async stop(): Promise<void> {
    await this.#browser.disconnect().catch(() => {})
    await this.#host.stop()
  }
}
