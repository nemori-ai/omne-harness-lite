import type { AssetRowView, AssetsProtocol } from '@omne-harness/assets-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'

export type AssetReferences = Readonly<{
  items: readonly AssetRowView[]
  state: 'reading' | 'ready' | 'stale'
}>

/** A successful snapshot survives an unreadable refresh; each completed observation reconnect rereads. */
export class AssetReferencesStore {
  #snapshot: AssetReferences = { items: [], state: 'reading' }
  #listeners = new Set<() => void>()
  #controller = new AbortController()
  #reading = false
  #again = false
  readonly client: ClientOf<AssetsProtocol>
  readonly tenant: TenantId
  readonly category: string
  constructor(client: ClientOf<AssetsProtocol>, tenant: TenantId, category: string) {
    this.client = client
    this.tenant = tenant
    this.category = category
  }
  getSnapshot = (): AssetReferences => this.#snapshot
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
  start(): void {
    void this.read()
    void this.#follow()
  }
  stop(): void {
    this.#controller.abort()
  }
  #set(snapshot: AssetReferences): void {
    if (this.#controller.signal.aborted) return
    this.#snapshot = snapshot
    for (const listener of this.#listeners) listener()
  }
  async read(): Promise<void> {
    if (this.#reading) {
      this.#again = true
      return
    }
    this.#reading = true
    try {
      let after: string | null = null
      const items: AssetRowView[] = []
      const cursors = new Set<string>()
      do {
        const answer = await this.client['list-assets']({
          tenant: this.tenant,
          category: this.category,
          after,
          limit: 100,
        })
        if (answer.outcome !== 'succeeded' || answer.body.completeness !== 'complete')
          throw new Error('unavailable')
        items.push(...answer.body.items)
        after = answer.body.next
        if (after !== null) {
          if (cursors.has(after)) throw new Error('repeated cursor')
          cursors.add(after)
        }
      } while (after !== null && !this.#controller.signal.aborted)
      this.#set({ items, state: 'ready' })
    } catch {
      this.#set({ ...this.#snapshot, state: 'stale' })
    } finally {
      this.#reading = false
      if (this.#again && !this.#controller.signal.aborted) {
        this.#again = false
        void this.read()
      }
    }
  }
  async #follow(): Promise<void> {
    const signal = this.#controller.signal
    while (!signal.aborted) {
      try {
        const frames = this.client.observe['observe-assets']({ tenant: this.tenant }, { signal })
        await this.read()
        for await (const _frame of frames) void this.read()
        if (!signal.aborted) this.#set({ ...this.#snapshot, state: 'stale' })
      } catch {
        this.#set({ ...this.#snapshot, state: 'stale' })
      }
      if (signal.aborted) return
      await new Promise<void>(resolve => {
        const finish = () => {
          clearTimeout(timer)
          signal.removeEventListener('abort', finish)
          resolve()
        }
        const timer = setTimeout(finish, 1000)
        signal.addEventListener('abort', finish, { once: true })
        if (signal.aborted) finish()
      })
    }
  }
}
