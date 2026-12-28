import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { callPreview } from './call-preview.ts'
import { EMPTY_CONTENT, mergeHistory, type HistoryEntry } from './content.ts'
import { conversationItems, type Part } from './conversation.ts'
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
const NOT_SAID = '在用一件工具'
const UNREAD: DoingNow = { kind: 'unread' }
const NOTHING: DoingNow = { kind: 'nothing' }
const UNREADABLE: DoingNow = { kind: 'unreadable' }

const timeOf = (entry: HistoryEntry | undefined): number =>
  entry?.at === undefined ? 0 : Date.parse(entry.at) || 0

type ToolCall = Extract<Part, { kind: 'tool-call' }>

function latestCall(entries: readonly HistoryEntry[]) {
  for (const item of conversationItems({ ...EMPTY_CONTENT, entries }, true).toReversed()) {
    if (item.kind !== 'message' || item.role !== 'assistant') continue
    const call = item.parts.findLast(
      (part): part is ToolCall => part.kind === 'tool-call' && part.name !== null,
    )
    if (call !== undefined)
      return { call, began: entries.find(({ entryId }) => entryId === item.key) }
  }
  return null
}

function wordsFor({ arguments: given }: ToolCall): string {
  const { lead, place, name } = callPreview(given)
  const preview = [lead, `${place}${name}`].filter(part => part !== '').join(' ')
  return intentOf(given) ?? (preview === '' ? NOT_SAID : preview)
}

export function doingOf(entries: readonly HistoryEntry[]): DoingNow {
  const latest = latestCall(entries)
  if (latest === null) return NOTHING
  const { call, began } = latest
  const over = call.result === null || call.result.outcome === 'background' ? null : call.result
  const ended = over && entries.findLast(({ kind }) => kind === 'message.tool')
  return {
    kind: 'doing',
    words: wordsFor(call),
    result: over?.brief ?? null,
    atMs: Math.max(timeOf(began), timeOf(ended ?? undefined)),
  }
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
