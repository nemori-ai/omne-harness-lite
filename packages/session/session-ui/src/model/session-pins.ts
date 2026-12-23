import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { refused, TENANT_UNREAD } from './notices.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'pin-session'>

/** The sessions a person keeps at the head of the list. Each try is its own control. */
export class SessionPins {
  private readonly client: Client

  constructor(client: Client) {
    this.client = client
  }

  /** Null: done; a text: why it was not, in the words a person reads. */
  async pin(tenant: string, session: string, pinned: boolean): Promise<string | null> {
    const notDone = pinned ? '没有置顶：' : '没有取消置顶：'
    const owner = readTenantText(tenant)
    if (owner === undefined) return `${notDone}${TENANT_UNREAD}`
    const controlId = crypto.randomUUID()
    const answer = await notSent(() =>
      this.client['pin-session']({ tenant: owner, session, controlId, pinned }),
    )
    return answer.outcome === 'succeeded' ? null : refused(answer.outcome, notDone).text
  }
}
