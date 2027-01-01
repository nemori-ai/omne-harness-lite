import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { notSent } from './session-driver.ts'
import type { ListedSession } from './session-list.ts'
import { sameReading } from './same-reading.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'list-sessions'>

/** The sessions a session sent out, as Session listed them last: the ones not archived, one page. */
export type ChildrenView =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'listed'; children: readonly ListedSession[] }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

const PAGE = 50

type Entry = { view: ChildrenView; listeners: Set<() => void>; issued: number }

/** Reads the children of a session while anything shows them: on the first look, then when told something changed. */
const UNREAD: ChildrenView = Object.freeze({ kind: 'unread' })

export class ChildSessionsStore {
  private readonly entries = new Map<string, Entry>()
  private readonly client: Client

  constructor(client: Client) {
    this.client = client
  }

  read(tenant: string, session: string): ChildrenView {
    return this.entries.get(`${tenant}\u0000${session}`)?.view ?? UNREAD
  }

  subscribe(tenant: string, session: string, listener: () => void): () => void {
    const key = `${tenant}\u0000${session}`
    const entry = this.entries.get(key) ?? {
      view: { kind: 'unread' },
      listeners: new Set(),
      issued: 0,
    }
    this.entries.set(key, entry)
    entry.listeners.add(listener)
    if (entry.issued === 0) void this.refresh(tenant, session)
    return () => {
      entry.listeners.delete(listener)
      if (entry.listeners.size === 0) this.entries.delete(key)
    }
  }

  async refresh(tenant: string, session: string): Promise<void> {
    const entry = this.entries.get(`${tenant}\u0000${session}`)
    if (entry === undefined) return
    const token = ++entry.issued
    const owner = readTenantText(tenant)
    const answer =
      owner === undefined
        ? ({ outcome: 'invalid' } as const)
        : await notSent(() =>
            this.client['list-sessions']({
              tenant: owner,
              cursor: null,
              parent: session,
              limit: PAGE,
            }),
          )
    if (token !== entry.issued) return
    const view: ChildrenView =
      answer.outcome === 'succeeded'
        ? { kind: 'listed', children: answer.body.sessions }
        : { kind: 'unreadable', reason: answer.outcome }
    if (sameReading(entry.view, view)) return
    entry.view = view
    for (const listener of entry.listeners) listener()
  }
}
