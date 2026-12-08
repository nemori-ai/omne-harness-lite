import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'read-loop-selection'>

/** Whether a session runs a graph handed in when it was created, the one fact that makes the graph its main area. */
export type LoopKind = 'unread' | 'graph' | 'other' | 'unreadable'

/** Reads it once for each session: only creation hands a session a graph, so what is read stays true. */
export class LoopKindsStore {
  private readonly held = new Map<string, LoopKind>()
  private readonly reading = new Set<string>()
  private readonly listeners = new Map<string, Set<() => void>>()
  private readonly client: Client

  constructor(client: Client) {
    this.client = client
  }

  read(tenant: string, session: string): LoopKind {
    return this.held.get(`${tenant}\u0000${session}`) ?? 'unread'
  }

  subscribe(tenant: string, session: string, listener: () => void): () => void {
    const key = `${tenant}\u0000${session}`
    const listening = this.listeners.get(key) ?? new Set()
    this.listeners.set(key, listening)
    listening.add(listener)
    const kind = this.read(tenant, session)
    if ((kind === 'unread' || kind === 'unreadable') && !this.reading.has(key))
      void this.load(tenant, session, key)
    return () => listening.delete(listener)
  }

  private async load(tenant: string, session: string, key: string): Promise<void> {
    this.reading.add(key)
    const owner = readTenantText(tenant)
    const answer =
      owner === undefined
        ? ({ outcome: 'invalid' } as const)
        : await notSent(() => this.client['read-loop-selection']({ tenant: owner, session }))
    this.reading.delete(key)
    this.held.set(
      key,
      answer.outcome !== 'succeeded'
        ? 'unreadable'
        : answer.body.selected === 'graph'
          ? 'graph'
          : 'other',
    )
    for (const listener of this.listeners.get(key) ?? []) listener()
  }
}
