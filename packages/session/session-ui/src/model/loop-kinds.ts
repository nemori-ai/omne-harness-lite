import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { KeptReads } from './kept-reads.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'read-loop-selection'>
type Asked = Readonly<{ tenant: string; session: string }>

/** Whether a session runs a graph handed in when it was created, the one fact that makes the graph its main area. */
export type LoopKind = 'unread' | 'graph' | 'other' | 'unreadable'

/** Reads it once for each session: only creation hands a session a graph, so what is read stays true. */
export class LoopKindsStore {
  private readonly kept: KeptReads<Asked, 'graph' | 'other'>

  constructor(client: Client) {
    this.kept = new KeptReads(
      ({ tenant, session }) => `${tenant}\u0000${session}`,
      async ({ tenant, session }) => {
        const owner = readTenantText(tenant)
        if (owner === undefined) return 'unreadable'
        const answer = await notSent(() =>
          client['read-loop-selection']({ tenant: owner, session }),
        )
        if (answer.outcome !== 'succeeded') return 'unreadable'
        return answer.body.selected === 'graph' ? 'graph' : 'other'
      },
    )
  }

  read(tenant: string, session: string): LoopKind {
    return this.kept.read({ tenant, session })
  }

  subscribe(tenant: string, session: string, listener: () => void): () => void {
    return this.kept.subscribe({ tenant, session }, listener)
  }
}
