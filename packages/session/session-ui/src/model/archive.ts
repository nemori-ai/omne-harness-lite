import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { refused, TENANT_UNREAD } from './notices.ts'
import { BACK_SETTLE_MS, notSent } from './session-driver.ts'
import { append, type ListPage } from './session-list.ts'

type Client = Pick<
  ClientOf<SessionProtocol>,
  'archive-session' | 'unarchive-session' | 'list-archived-sessions'
>
type Answer<K extends keyof Client> = Awaited<ReturnType<Client[K]>>
type Listed = Extract<Answer<'list-archived-sessions'>, { outcome: 'succeeded' }>['body']
export type ArchivedItem = Listed['sessions'][number]

/** The archived list as Session answered it last, for the title text it was asked with. */
export type ArchivedView =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'listed'; title: string; page: Listed }>
  | Readonly<{ kind: 'unreadable'; title: string; reason: string }>

// A person archiving is the usual way and says nothing; only the other ways are named.
const BY: Readonly<Record<NonNullable<ArchivedItem['archivedBy']>, string | null>> = {
  person: null,
  auto: '闲置后自动归档',
  parent: '随上级会话归档',
}

export const archivedByText = (item: ArchivedItem): string | null =>
  item.archivedBy === null ? '归档方式不明' : BY[item.archivedBy]

// Only what an archive withdrew is told, as withdrawn: a call asked to stop is not one proven stopped (C28).
export function archiveText(answer: Answer<'archive-session'>): string | null {
  if (answer.outcome !== 'succeeded') return refused(answer.outcome, '归档没有完成：').text
  if (answer.body.kind === 'already-archived') return null
  const { runs, backgroundCalls } = answer.body
  const parts = [
    ...(runs === 0 ? [] : [`收起了 ${runs} 轮`]),
    ...(backgroundCalls === 0 ? [] : [`撤回了 ${backgroundCalls} 项后台调用`]),
  ]
  return parts.length === 0 ? null : `归档时${parts.join('，')}`
}

export function unarchiveText(answer: Answer<'unarchive-session'>): string | null {
  return answer.outcome === 'succeeded' ? null : refused(answer.outcome, '撤销归档没有完成：').text
}

/** One read under way, of the titles it asks for. `again`: the list changed since it began. */
type Reading = { readonly title: string; again: boolean }

type Entry = {
  view: ArchivedView
  answered: Map<string, boolean>
  listeners: Set<() => void>
  open: boolean
  /** The read whose answer counts; an answer to any other is let go. */
  reading: Reading | null
  /** The read a burst of changes asked for, until the burst settles. */
  soon: ReturnType<typeof setTimeout> | undefined
}

function stopWaiting(entry: Entry): void {
  clearTimeout(entry.soon)
  entry.soon = undefined
}

/** Another reader of archived rows: the directory the search and the paper read through. */
export type ArchivedRows = Readonly<{
  subscribe: (tenant: string, listener: () => void) => () => void
  has: (tenant: string, session: string) => boolean
  scan: (tenant: string, after: ListPage) => void
}>

/** Whether a session is archived, as the client already knows it, and the way back from it. */
export type ArchivedStanding = Readonly<{
  subscribe: (tenant: string, listener: () => void) => () => void
  read: (tenant: string, session: string) => boolean
  restore: (tenant: string, session: string) => Promise<string | null>
  recheck: (tenant: string, after: ListPage) => void
}>

export function archivedStanding(store: ArchiveStore, rows: ArchivedRows): ArchivedStanding {
  return {
    subscribe: (tenant, listener) => {
      const stops = [store.subscribe(tenant, listener), rows.subscribe(tenant, listener)]
      return () => {
        for (const stop of stops) stop()
      }
    },
    read: (tenant, session) => store.archived(tenant, session) ?? rows.has(tenant, session),
    restore: (tenant, session) => store.unarchive(tenant, session),
    recheck: (tenant, after) => rows.scan(tenant, after),
  }
}

// Session is the authority: the store reads the archived list again after every change it asks.
export class ArchiveStore {
  private readonly entries = new Map<string, Entry>()
  private readonly client: Client

  constructor(client: Client) {
    this.client = client
  }

  read(tenant: string): ArchivedView {
    return this.entries.get(tenant)?.view ?? { kind: 'unread' }
  }

  subscribe(tenant: string, listener: () => void): () => void {
    const entry = this.#entry(tenant)
    entry.listeners.add(listener)
    return () => entry.listeners.delete(listener)
  }

  archived(tenant: string, session: string): boolean | undefined {
    const entry = this.entries.get(tenant)
    const answered = entry?.answered.get(session)
    if (answered !== undefined || entry?.view.kind !== 'listed') return answered
    return entry.view.page.sessions.some(item => item.session === session) || undefined
  }

  /** The list is open for the person until it is let go: only an open list follows the changes made elsewhere. */
  open(tenant: string): () => void {
    const entry = this.#entry(tenant)
    entry.open = true
    return () => {
      entry.open = false
      stopWaiting(entry)
    }
  }

  /** The list of the tenant may have changed, or the person is back: an open list is read again once the burst settles. */
  changed(tenant: string): void {
    const entry = this.entries.get(tenant)
    if (entry === undefined || !entry.open || entry.soon !== undefined) return
    entry.soon = setTimeout(() => {
      entry.soon = undefined
      if (entry.reading === null) void this.#reread(tenant)
      else entry.reading.again = true
    }, BACK_SETTLE_MS)
  }

  /** The first page of the titles asked for, in place of what is shown and of any read under way. */
  load(tenant: string, title: string): Promise<void> {
    return this.#read(tenant, title, null)
  }

  /** The page after those shown; while a read is under way there is none yet. */
  async more(tenant: string): Promise<void> {
    const { view, reading } = this.#entry(tenant)
    if (reading !== null || view.kind !== 'listed' || view.page.next === null) return
    await this.#read(tenant, view.title, view.page)
  }

  async archive(tenant: string, session: string): Promise<string | null> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return `归档没有送达：${TENANT_UNREAD}`
    const controlId = crypto.randomUUID()
    const answer = await notSent(() =>
      this.client['archive-session']({ tenant: owner, session, controlId }),
    )
    if (answer.outcome === 'succeeded') this.#answer(tenant, session, true)
    await this.#reread(tenant)
    return archiveText(answer)
  }

  async unarchive(tenant: string, session: string): Promise<string | null> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return `撤销归档没有送达：${TENANT_UNREAD}`
    const controlId = crypto.randomUUID()
    const answer = await notSent(() =>
      this.client['unarchive-session']({ tenant: owner, session, controlId }),
    )
    if (answer.outcome === 'succeeded') this.#answer(tenant, session, false)
    await this.#reread(tenant)
    return unarchiveText(answer)
  }

  #entry(tenant: string): Entry {
    const entry = this.entries.get(tenant) ?? {
      view: { kind: 'unread' },
      answered: new Map(),
      listeners: new Set(),
      open: false,
      reading: null,
      soon: undefined,
    }
    this.entries.set(tenant, entry)
    return entry
  }

  #answer(tenant: string, session: string, archived: boolean): void {
    const entry = this.#entry(tenant)
    entry.answered.set(session, archived)
    for (const listener of entry.listeners) listener()
  }

  /** What was asked for last, read anew as far down as an open list shows it. */
  async #reread(tenant: string): Promise<void> {
    const { view, reading, open } = this.#entry(tenant)
    const asked = reading ?? (view.kind === 'unread' ? null : view)
    if (asked === null) return
    const isShown = open && view.kind === 'listed' && view.title === asked.title
    await this.#read(tenant, asked.title, null, isShown ? view.page.sessions.length : 0)
  }

  /** Reads on from `page`, or from the start, until `rows` rows are gathered, and only then shows them, whole. */
  async #read(tenant: string, title: string, page: Listed | null, rows = 0): Promise<void> {
    const entry = this.#entry(tenant)
    const mine: Reading = { title, again: false }
    entry.reading = mine
    // A read from the start answers every change told before it.
    if (page === null) stopWaiting(entry)
    let view: ArchivedView
    let gathered = page
    do {
      const answer = await this.#ask(tenant, title, gathered?.next ?? null)
      if (entry.reading !== mine) return
      if (answer.outcome !== 'succeeded') {
        view = { kind: 'unreadable', title, reason: answer.outcome }
        break
      }
      gathered = gathered === null ? answer.body : append(gathered, answer.body)
      view = { kind: 'listed', title, page: gathered }
    } while (gathered.next !== null && gathered.sessions.length < rows)
    entry.reading = null
    entry.view = view
    for (const listener of entry.listeners) listener()
    if (mine.again && entry.open) void this.#reread(tenant)
  }

  async #ask(tenant: string, title: string, cursor: string | null) {
    const owner = readTenantText(tenant)
    if (owner === undefined) return { outcome: 'invalid' } as const
    const titleContains = title.trim() === '' ? null : title.trim()
    return notSent(() =>
      this.client['list-archived-sessions']({
        tenant: owner,
        cursor,
        titleContains,
        conversations: true,
      }),
    )
  }
}
