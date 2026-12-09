import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { KeptReads, type Kept } from './kept-reads.ts'
import { toPlain, type Plain } from './plain.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'read-call-record'>

/** A call the loop made of its own, as its record in the session's history names it. */
export type RecordAsked = Readonly<{ tenant: string; session: string; entry: string }>
/** What the call was asked, and what it gave back: the value the graph heard, or that a cancel withdrew it. */
export type CallRecord = Readonly<{ request: Plain; answer: Plain }>

/** A record never changes once kept, so each is read once, when a person first looks at its stop. */
export class CallRecordsStore {
  private readonly kept: KeptReads<RecordAsked, CallRecord>

  constructor(client: Client) {
    this.kept = new KeptReads(
      ({ tenant, session, entry }) => `${tenant}\u0000${session}\u0000${entry}`,
      async ({ tenant, session, entry }): Promise<Kept<CallRecord>> => {
        const owner = readTenantText(tenant)
        if (owner === undefined) return 'unreadable'
        const answer = await notSent(() =>
          client['read-call-record']({ tenant: owner, session, entry }),
        )
        if (answer.outcome !== 'succeeded') return 'unreadable'
        return { request: toPlain(answer.body.request), answer: toPlain(answer.body.answer) }
      },
    )
  }

  read(asked: RecordAsked): Kept<CallRecord> | 'unread' {
    return this.kept.read(asked)
  }

  subscribe(asked: RecordAsked, listener: () => void): () => void {
    return this.kept.subscribe(asked, listener)
  }

  again(asked: RecordAsked): Promise<void> {
    return this.kept.again(asked)
  }
}
