import type {
  BrowserCookie,
  BrowserDriver,
  BrowserStorageOrigin,
  DriverPage,
  PageNews,
  ScopeKey,
} from '@omne-harness/browser'
import type { PageEvent } from '@omne-harness/browser-contract'
import type { FileRoom } from './file-room.ts'
import type { HostProcess } from './host-process.ts'
import type { HostCommand, HostReply } from './host-protocol.ts'
import { HostPage } from './page.ts'

/** What a host answers a command it carried out; anything else, the host gone included, rejects. */
export type HostAsk = <C extends HostCommand>(
  command: C,
) => Promise<Extract<HostReply, { readonly to: C['do'] }>>

/** The driver of one host: every page is known by the target the host names. */
export class HostDriver implements BrowserDriver {
  readonly ended: Promise<void>
  readonly #host: HostProcess
  readonly #files: FileRoom
  readonly #pages = new Map<string, HostPage>()
  #opened: Parameters<BrowserDriver['onOpened']>[0] | undefined
  readonly #cookies: ((identity: ScopeKey) => void)[] = []
  readonly #storage: ((identity: ScopeKey) => void)[] = []

  constructor(host: HostProcess, files: FileRoom) {
    this.#host = host
    this.#files = files
    this.ended = host.ended.then(() => {})
  }

  /** What the host saw a page do, handed to that page. */
  heard(target: string, happened: PageEvent): void {
    this.#pages.get(target)?.heard(happened)
  }

  told(target: string, news: PageNews): void {
    this.#pages.get(target)?.told(news)
  }

  opened(target: string, by: string): void {
    const opener = this.#pages.get(by)
    let gate: (() => boolean) | undefined
    const page = this.#page(target, () => gate?.() ?? false)
    if (opener !== undefined) gate = this.#opened?.(opener, page)
    if (gate === undefined) void page.close().catch(() => undefined)
  }

  onOpened(listener: Parameters<BrowserDriver['onOpened']>[0]): void {
    this.#opened = listener
  }

  cookiesChanged(identity: ScopeKey): void {
    for (const listener of this.#cookies) listener(identity)
  }

  storageChanged(identity: ScopeKey): void {
    for (const listener of this.#storage) listener(identity)
  }

  readonly #ask: HostAsk = async command => {
    const answer = await this.#host.ask(command)
    if (answer === undefined || typeof answer === 'string' || answer.to !== command.do)
      throw new Error(`the host did not ${command.do}: ${String(answer)}`)
    return answer as Extract<HostReply, { readonly to: (typeof command)['do'] }>
  }

  async open(identity: ScopeKey, gate: () => boolean): Promise<DriverPage> {
    const { target } = await this.#ask({ do: 'open', identity })
    return this.#page(target, gate)
  }

  #page(target: string, gate: () => boolean): HostPage {
    const page = new HostPage(target, this.#ask, this.#files, gate, () =>
      this.#pages.delete(target),
    )
    this.#pages.set(target, page)
    return page
  }

  async forget(identity: ScopeKey): Promise<void> {
    await this.#host.ask({ do: 'forget', identity })
  }

  async export(identity: ScopeKey): Promise<readonly BrowserCookie[]> {
    return (await this.#ask({ do: 'export', identity })).cookies
  }

  async import(identity: ScopeKey, cookies: readonly BrowserCookie[]): Promise<void> {
    await this.#ask({ do: 'import', identity, cookies })
  }

  onCookies(listener: (identity: ScopeKey) => void): void {
    this.#cookies.push(listener)
  }

  async exportStorage(identity: ScopeKey): Promise<readonly BrowserStorageOrigin[]> {
    return (await this.#ask({ do: 'export-storage', identity })).origins
  }

  async importStorage(identity: ScopeKey, origins: readonly BrowserStorageOrigin[]): Promise<void> {
    await this.#ask({ do: 'import-storage', identity, origins })
  }

  onStorage(listener: (identity: ScopeKey) => void): void {
    this.#storage.push(listener)
  }

  async stop(): Promise<void> {
    await this.#host.stop()
  }
}
