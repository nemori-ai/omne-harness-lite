import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { refused, TENANT_UNREAD } from './notices.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'rename-session'>

/** The most characters the field of a title takes: the limit the server keeps. */
export const TITLE_CHARACTERS = 80

const NOT_DONE = '标题没有改成：'

/** The name a person gives a session. Each try is its own control: asked twice, it is two renames. */
export class SessionNames {
  private readonly client: Client

  constructor(client: Client) {
    this.client = client
  }

  /** Empty text takes the name away. Null: done; a text: why it was not, in the words a person reads. */
  async rename(tenant: string, session: string, title: string): Promise<string | null> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return `${NOT_DONE}${TENANT_UNREAD}`
    const controlId = crypto.randomUUID()
    const answer = await notSent(() =>
      this.client['rename-session']({ tenant: owner, session, controlId, title }),
    )
    if (answer.outcome === 'succeeded') return null
    if (answer.outcome === 'invalid') return `${NOT_DONE}最多 ${String(TITLE_CHARACTERS)} 个字符。`
    return refused(answer.outcome, NOT_DONE).text
  }
}
