import type { browserProtocol } from '@omne-harness/browser-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'

export type BrowserClient = ClientOf<typeof browserProtocol>
export type Schedule = (delayMs: number, run: () => void) => () => void

export const timeout: Schedule = (delayMs, run) => {
  const handle = setTimeout(run, delayMs)
  return () => clearTimeout(handle)
}

/** How many times the server said the tabs of one tenant may have changed; whoever shows them reads again at each. */
export class BrowserWatch {
  #seen = 0
  #holders = 0
  #watching: AbortController | null = null
  #retry: (() => void) | null = null
  readonly #listeners = new Set<() => void>()
  readonly #client: BrowserClient
  readonly #tenant: TenantId
  readonly #schedule: Schedule
  readonly #retryMs: number

  constructor(
    deps: Readonly<{
      client: BrowserClient
      tenant: TenantId
      schedule?: Schedule
      retryMs?: number
    }>,
  ) {
    this.#client = deps.client
    this.#tenant = deps.tenant
    this.#schedule = deps.schedule ?? timeout
    this.#retryMs = deps.retryMs ?? 5_000
  }

  getSeen = (): number => this.#seen
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  retain = (): (() => void) => {
    this.#holders += 1
    if (this.#holders === 1) void this.#watch()
    let held = true
    return () => {
      if (!held) return
      held = false
      this.#holders -= 1
      if (this.#holders > 0) return
      this.#watching?.abort()
      this.#watching = null
      this.#retry?.()
      this.#retry = null
    }
  }

  async #watch(): Promise<void> {
    const controller = new AbortController()
    this.#watching = controller
    try {
      const frames = this.#client.observe['observe-browser'](
        { tenant: this.#tenant },
        { signal: controller.signal },
      )
      for await (const _frame of frames) {
        if (controller.signal.aborted) break
        this.#seen += 1
        for (const listener of this.#listeners) listener()
      }
    } catch {}
    if (controller.signal.aborted || this.#holders === 0) return
    this.#retry = this.#schedule(this.#retryMs, () => {
      this.#retry = null
      if (this.#holders > 0) void this.#watch()
    })
  }
}
