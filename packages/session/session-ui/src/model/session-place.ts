import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { Cells } from './offered-choices.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'read-session-place'>

/** Where a session belongs for a person: the row of the list it is under, the session that dispatched the work to it, its parent. */
export type SessionPlace = Readonly<{
  conversation: string
  earlier: string | null
  parent: string | null
  /** The title its row of the directory holds: a child is in no list, so its page reads it here. */
  title?: string | null | undefined
}>

const keyOf = (tenant: string, session: string) => `${tenant}\u0000${session}`

/** The place of each session a person opened, as the server last said it; a read that fails keeps the last one. */
export class SessionPlaces {
  private readonly places = new Cells<SessionPlace | null>(null)
  private readonly reading = new Map<string, Promise<void>>()
  private readonly client: Client

  constructor(client: Client) {
    this.client = client
  }

  read(tenant: string, session: string): SessionPlace | null {
    return this.places.read(keyOf(tenant, session))
  }

  subscribe(tenant: string, session: string, listener: () => void): () => void {
    return this.places.subscribe(keyOf(tenant, session), listener)
  }

  // The list and the page both ask for the session on show: one read under way answers both.
  load(tenant: string, session: string): Promise<void> {
    const key = keyOf(tenant, session)
    const under = this.reading.get(key)
    if (under !== undefined) return under
    const read = this.ask(tenant, session).finally(() => this.reading.delete(key))
    this.reading.set(key, read)
    return read
  }

  private async ask(tenant: string, session: string): Promise<void> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return
    const answer = await notSent(() =>
      this.client['read-session-place']({ tenant: owner, session }),
    )
    if (answer.outcome === 'succeeded') this.places.show(keyOf(tenant, session), answer.body)
  }
}
