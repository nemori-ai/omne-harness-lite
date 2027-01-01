import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { ToolCallChild, ToolProtocol } from '@omne-harness/tool-protocol'

type Client = Pick<ClientOf<ToolProtocol>, 'list-call-children'>

/** The positions under a call as this view keeps them: the last table read, or why none was. */
export type CallChildrenView =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'listed'; items: readonly ToolCallChild[] }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

/** A table longer than this many pages is shown up to here. */
const MAX_PAGES = 20
/** Of so many calls, the latest read, the page knows what it showed of them until it is loaded again. */
const SHOWN_KEPT = 32

type Entry = {
  view: CallChildrenView
  listeners: Set<() => void>
  timer: number | null
  over: boolean
}
const GOES_ON: ReadonlySet<ToolCallChild['state']> = new Set([
  'queued',
  'running',
  'waiting',
  'background',
])
const keyOf = (tenant: string, reference: string) => `${tenant}\u0000${reference}`

// Reads the whole table again while the view is shown; a read that fails keeps the table read before.
export class CallChildrenStore {
  private readonly entries = new Map<string, Entry>()
  private readonly shown = new Map<string, ReadonlyMap<number, string>>()
  private readonly client: Client
  private readonly every: number

  constructor(client: Client, every = 2000) {
    this.client = client
    this.every = every
  }

  read(tenant: string, reference: string): CallChildrenView {
    return this.entries.get(keyOf(tenant, reference))?.view ?? { kind: 'unread' }
  }

  /** What the page showed of one position, which its history may not keep. */
  shownOf(tenant: string, reference: string, ordinal: number): string | null {
    return this.shown.get(keyOf(tenant, reference))?.get(ordinal) ?? null
  }

  /** The call is over: once every position has an end, or Tool has no such call, it is not asked again. */
  over(tenant: string, reference: string): void {
    const entry = this.entries.get(keyOf(tenant, reference))
    if (entry !== undefined) entry.over = true
  }

  subscribe(tenant: string, reference: string, listener: () => void): () => void {
    const key = keyOf(tenant, reference)
    const entry: Entry = this.entries.get(key) ?? {
      view: { kind: 'unread' },
      listeners: new Set(),
      timer: null,
      over: false,
    }
    this.entries.set(key, entry)
    entry.listeners.add(listener)
    if (entry.timer === null) {
      void this.refresh(tenant, reference)
      entry.timer = window.setInterval(() => void this.refresh(tenant, reference), this.every)
    }
    return () => {
      entry.listeners.delete(listener)
      if (entry.listeners.size > 0) return
      this.rest(entry)
      if (this.entries.get(key) === entry) this.entries.delete(key)
    }
  }

  private rest(entry: Entry): void {
    if (entry.timer !== null) window.clearInterval(entry.timer)
    entry.timer = null
  }

  private remember(key: string, items: readonly ToolCallChild[]): void {
    this.shown.delete(key)
    this.shown.set(key, new Map(items.map(({ ordinal, preview }) => [ordinal, preview])))
    for (const oldest of this.shown.keys()) {
      if (this.shown.size <= SHOWN_KEPT) break
      this.shown.delete(oldest)
    }
  }

  async refresh(tenant: string, reference: string): Promise<void> {
    const key = keyOf(tenant, reference)
    const entry = this.entries.get(key)
    const owner = readTenantText(tenant)
    if (entry === undefined || owner === undefined) return
    const items: ToolCallChild[] = []
    let cursor: string | null = null
    let failed: string | null = null
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answer = await Promise.resolve()
        .then(() => this.client['list-call-children']({ tenant: owner, reference, cursor }))
        .catch(() => ({ outcome: 'unavailable' as const }))
      if (answer.outcome !== 'succeeded') {
        failed = answer.outcome
        break
      }
      items.push(...answer.body.items)
      cursor = answer.body.next
      if (cursor === null) break
    }
    const isSettled = failed === null && !items.some(({ state }) => GOES_ON.has(state))
    if (entry.over && (failed === 'denied' || isSettled)) this.rest(entry)
    if (failed === null) {
      entry.view = { kind: 'listed', items }
      this.remember(key, items)
    } else if (entry.view.kind !== 'listed') entry.view = { kind: 'unreadable', reason: failed }
    for (const listener of entry.listeners) listener()
  }
}
