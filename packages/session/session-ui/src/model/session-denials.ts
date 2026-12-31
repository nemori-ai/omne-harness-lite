import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { refused, TENANT_UNREAD } from './notices.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'list-session-denials' | 'lift-session-denial'>
type Answer<K extends keyof Client> = Awaited<ReturnType<Client[K]>>
export type SessionDenial = Extract<
  Answer<'list-session-denials'>,
  { outcome: 'succeeded' }
>['body']['denials'][number]

export const denialKey = ({ capabilityId, enforcementKey, target }: SessionDenial): string =>
  JSON.stringify([capabilityId, enforcementKey, target ?? null])

const NOT_LIFTED = '没有改回：'
function liftText(answer: Answer<'lift-session-denial'>): string | null {
  switch (answer.outcome) {
    case 'succeeded':
      return null
    case 'not-found':
      return '这一项已经改回了'
    case 'conflict':
      return '没有改回：这段对话的权限刚在别处改过，再点一次'
    case 'unknown':
      return '不知道改没改回，以现在显示的为准'
    default:
      return refused(answer.outcome, NOT_LIFTED).text
  }
}

/** What a person prohibited for one session. Session is the authority: the menu reads it each time it opens. */
export class SessionDenials {
  private readonly client: Client

  constructor(client: Client) {
    this.client = client
  }

  /** An outcome code where they cannot be read. */
  async read(tenant: string, session: string): Promise<readonly SessionDenial[] | string> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return 'invalid'
    const answer = await notSent(() =>
      this.client['list-session-denials']({ tenant: owner, session }),
    )
    return answer.outcome === 'succeeded' ? answer.body.denials : answer.outcome
  }

  /** Null: taken back; a text: why it was not, in the words a person reads. */
  async lift(tenant: string, session: string, denial: SessionDenial): Promise<string | null> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return `${NOT_LIFTED}${TENANT_UNREAD}`
    const { title: _title, ...gate } = denial
    const body = { tenant: owner, session, controlId: crypto.randomUUID(), ...gate }
    return liftText(await notSent(() => this.client['lift-session-denial'](body)))
  }
}
