import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { callPreview } from './call-preview.ts'
import { EMPTY_CONTENT, mergeHistory, type HistoryEntry } from './content.ts'
import { conversationItems } from './conversation.ts'
import { intentOf } from './plain.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'read-history'>

/** The one thing a session does now: its latest call, in the words it gave for it. `result`: what it came to, in a few words, once it is over. */
export type DoingNow =
  | Readonly<{ kind: 'unread' | 'unreadable' | 'nothing' }>
  | Readonly<{ kind: 'doing'; words: string; result: string | null; atMs: number }>

export interface SessionDoing {
  /** The same value until something of it changed. */
  read(tenant: string, session: string): DoingNow
  subscribe(tenant: string, session: string, listener: () => void): () => void
}

type Asked = Parameters<Client['read-history']>[0]
type Answer = Awaited<ReturnType<Client['read-history']>> | Readonly<{ outcome: 'unavailable' }>

/** Room for the last few calls; what they gave back is mostly cut off. */
const PAGE_BYTES = '32768'
const PAGES = 3
const EVERY_MS = 2_000
const UNREAD: DoingNow = { kind: 'unread' }
const NOTHING: DoingNow = { kind: 'nothing' }
const UNREADABLE: DoingNow = { kind: 'unreadable' }

const timeOf = (entry: HistoryEntry | undefined): number | null => {
  const at = entry?.at === undefined ? Number.NaN : Date.parse(entry.at)
  return Number.isNaN(at) ? null : at
}

export function doingOf(entries: readonly HistoryEntry[]): DoingNow {
  const items = conversationItems({ ...EMPTY_CONTENT, entries }, true)
  for (const item of items.toReversed()) {
    if (item.kind !== 'message' || item.role !== 'assistant') continue
    const call = item.parts.findLast(part => part.kind === 'tool-call')
    if (call?.kind !== 'tool-call' || call.name === null) continue
    const { lead, place, name } = callPreview(call.arguments)
    const preview = [lead, `${place}${name}`].filter(part => part !== '').join(' ')
    const began = entries.find(({ entryId }) => entryId === item.key)
    const isOver = call.result !== null && call.result.outcome !== 'background'
    const ended = isOver ? entries.findLast(({ kind }) => kind === 'message.tool') : undefined
    return {
      kind: 'doing',
      words: intentOf(call.arguments) ?? (preview === '' ? call.name : preview),
      result: isOver ? (call.result?.brief ?? null) : null,
      atMs: Math.max(timeOf(began) ?? 0, timeOf(ended) ?? 0),
    }
  }
  return NOTHING
}

const same = (one: DoingNow, other: DoingNow): boolean =>
  JSON.stringify(one) === JSON.stringify(other)
const isSeen = (): boolean =>
  typeof document === 'undefined' || document.visibilityState !== 'hidden'

type Entry = {
  now: DoingNow
  isReading: boolean
  readonly listeners: Set<() => void>
  timer: ReturnType<typeof setInterval>
}

/** Reads the end of a session's history again and again while somebody looks at what it does, and not one time more.
 *  An observation of each would take a place of the tenant's for every line of work. */
export class DoingStore implements SessionDoing {
  private readonly entries = new Map<string, Entry>()
  private readonly client: Client
  private readonly every: number

  constructor(client: Client, every = EVERY_MS) {
    this.client = client
    this.every = every
  }

  read(tenant: string, session: string): DoingNow {
    return this.entries.get(keyOf(tenant, session))?.now ?? UNREAD
  }

  subscribe(tenant: string, session: string, listener: () => void): () => void {
    const key = keyOf(tenant, session)
    const entry = this.entries.get(key) ?? this.start(key, tenant, session)
    const mine = (): void => listener()
    entry.listeners.add(mine)
    return () => {
      if (!entry.listeners.delete(mine) || entry.listeners.size > 0) return
      clearInterval(entry.timer)
      this.entries.delete(key)
    }
  }

  private start(key: string, tenant: string, session: string): Entry {
    const again = (): void => {
      if (isSeen() && !entry.isReading) void this.refresh(entry, tenant, session)
    }
    const entry: Entry = {
      now: UNREAD,
      isReading: false,
      listeners: new Set(),
      timer: setInterval(again, this.every),
    }
    this.entries.set(key, entry)
    void this.refresh(entry, tenant, session)
    return entry
  }

  private async refresh(entry: Entry, tenant: string, session: string): Promise<void> {
    entry.isReading = true
    const next = await this.latest(tenant, session)
    entry.isReading = false
    if (same(entry.now, next)) return
    entry.now = next
    for (const listener of entry.listeners) listener()
  }

  /** Reads further back while the last page has no call in it, as when what one gave back fills it. */
  private async latest(tenant: string, session: string): Promise<DoingNow> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return UNREADABLE
    let content = EMPTY_CONTENT
    let cursor: string | null = null
    for (let page = 0; page < PAGES; page += 1) {
      const target = { tenant: owner, session }
      const body: Asked =
        cursor === null
          ? { ...target, cursor, direction: 'backward', pageBytes: PAGE_BYTES }
          : { ...target, cursor }
      const answer: Answer = await notSent((): Promise<Answer> => this.client['read-history'](body))
      if (answer.outcome !== 'succeeded') return UNREADABLE
      content = mergeHistory(content, answer.body.entries)
      const doing = doingOf(content.entries)
      cursor = answer.body.next
      if (doing.kind === 'doing' || cursor === null) return doing
    }
    return NOTHING
  }
}

const keyOf = (tenant: string, session: string): string => `${tenant}\u0000${session}`
