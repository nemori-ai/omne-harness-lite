import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { notSent } from './session-driver.ts'
import type { ListPage } from './session-list.ts'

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

// What was withdrawn is said as withdrawn: a call asked to stop is not one proven stopped (C28).
export function archiveText(answer: Answer<'archive-session'>): string {
  if (answer.outcome !== 'succeeded') return `归档没有完成：${answer.outcome}`
  if (answer.body.kind === 'already-archived') return '它已经归档了'
  const { runs, backgroundCalls } = answer.body
  const parts = [
    ...(runs === 0 ? [] : [`收起 ${runs} 轮`]),
    ...(backgroundCalls === 0 ? [] : [`撤回 ${backgroundCalls} 项后台调用`]),
  ]
  return parts.length === 0 ? '已归档' : `已归档；${parts.join('，')}`
}

export function unarchiveText(answer: Answer<'unarchive-session'>): string {
  if (answer.outcome !== 'succeeded') return `撤销归档没有完成：${answer.outcome}`
  return answer.body.kind === 'unarchived' ? '已撤销归档' : '它没有归档'
}

type Entry = { view: ArchivedView; answered: Map<string, boolean>; listeners: Set<() => void> }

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
  restore: (tenant: string, session: string) => Promise<string>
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

  async load(tenant: string, title: string, more = false): Promise<void> {
    const owner = readTenantText(tenant)
    const shown = this.read(tenant)
    const cursor = more && shown.kind === 'listed' ? shown.page.next : null
    const titleContains = title.trim() === '' ? null : title.trim()
    const answer =
      owner === undefined
        ? ({ outcome: 'invalid' } as const)
        : await notSent(() =>
            this.client['list-archived-sessions']({ tenant: owner, cursor, titleContains }),
          )
    const view: ArchivedView =
      answer.outcome !== 'succeeded'
        ? { kind: 'unreadable', title, reason: answer.outcome }
        : cursor !== null && shown.kind === 'listed'
          ? {
              kind: 'listed',
              title,
              page: { ...answer.body, sessions: [...shown.page.sessions, ...answer.body.sessions] },
            }
          : { kind: 'listed', title, page: answer.body }
    const entry = this.entries.get(tenant)
    if (entry === undefined) return
    entry.view = view
    for (const listener of entry.listeners) listener()
  }

  async archive(tenant: string, session: string): Promise<string> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return '归档没有送达：租户读不懂'
    const controlId = crypto.randomUUID()
    const answer = await notSent(() =>
      this.client['archive-session']({ tenant: owner, session, controlId }),
    )
    if (answer.outcome === 'succeeded') this.#answer(tenant, session, true)
    await this.reload(tenant)
    return archiveText(answer)
  }

  async unarchive(tenant: string, session: string): Promise<string> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return '撤销归档没有送达：租户读不懂'
    const controlId = crypto.randomUUID()
    const answer = await notSent(() =>
      this.client['unarchive-session']({ tenant: owner, session, controlId }),
    )
    if (answer.outcome === 'succeeded') this.#answer(tenant, session, false)
    await this.reload(tenant)
    return unarchiveText(answer)
  }

  #entry(tenant: string): Entry {
    const entry = this.entries.get(tenant) ?? {
      view: { kind: 'unread' },
      answered: new Map(),
      listeners: new Set(),
    }
    this.entries.set(tenant, entry)
    return entry
  }

  #answer(tenant: string, session: string, archived: boolean): void {
    const entry = this.#entry(tenant)
    entry.answered.set(session, archived)
    for (const listener of entry.listeners) listener()
  }

  private async reload(tenant: string): Promise<void> {
    const shown = this.read(tenant)
    if (shown.kind !== 'unread') await this.load(tenant, shown.title)
  }
}
