import type {
  BrowserCookie,
  BrowserDriver,
  BrowserStorageOrigin,
  DriverPage,
  ScopeKey,
} from '@omne-harness/browser'
import type { PageEvent } from '@omne-harness/browser-contract'
import type { HostProcess } from './host-process.ts'
import type { HostCommand, HostReply } from './host-protocol.ts'
import { type AroundAction, HostPage } from './page.ts'

/** What a host answers a command it carried out; anything else, the host gone included, rejects. */
export type HostAsk = <C extends HostCommand>(
  command: C,
) => Promise<Extract<HostReply, { readonly to: C['do'] }>>

/** The driver of one host: every page is known by the target the host names. */
export class HostDriver implements BrowserDriver {
  readonly ended: Promise<void>
  readonly #host: HostProcess
  readonly #around: AroundAction
  readonly #pages = new Map<string, HostPage>()
  readonly #cookies: ((identity: ScopeKey) => void)[] = []
  readonly #storage: ((identity: ScopeKey) => void)[] = []

  constructor(host: HostProcess, around: AroundAction) {
    this.#host = host
    this.#around = around
    this.ended = host.ended.then(() => {})
  }

  /** What the host saw a page do, handed to that page. */
  heard(target: string, happened: PageEvent): void {
    this.#pages.get(target)?.heard(happened)
  }

  /** The person hid the shown window of a page themselves. */
  hidden(target: string): void {
    this.#pages.get(target)?.hiddenByPerson()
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

  async open(identity: ScopeKey): Promise<DriverPage> {
    const { target } = await this.#ask({ do: 'open', identity })
    const page = new HostPage(target, this.#ask, this.#around, () => this.#pages.delete(target))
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
