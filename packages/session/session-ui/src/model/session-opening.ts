import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { TENANT_UNREAD } from './notices.ts'
import { notSent } from './session-driver.ts'
import { notMade } from './session-start.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'create-session' | 'query-create-session'>

/** Opens a session that is there, or a new one that works in an instance, with a tab beside it if one is named. */
export type SessionOpening = Readonly<{
  open: (
    given: Readonly<{
      scope: string
      in: Readonly<{ session: string }> | Readonly<{ workspace: string; instance: string }>
      side: string | null
    }>,
  ) => Promise<
    Readonly<{ kind: 'opened'; session: string }> | Readonly<{ kind: 'not-opened'; reason: string }>
  >
}>

type Made = Readonly<{ session: string }> | Readonly<{ reason: string }>
const NOT_KNOWN = '不知道会话建好没有，看一下会话列表再说'

async function made(
  client: Client,
  scope: string,
  { workspace, instance }: Readonly<{ workspace: string; instance: string }>,
): Promise<Made> {
  const tenant = readTenantText(scope)
  if (tenant === undefined) return { reason: TENANT_UNREAD }
  const createCallId = crypto.randomUUID()
  const resource = { kind: 'workspace', workspace, instance } as const
  const answer = await notSent(() =>
    client['create-session']({ createCallId, resource, purpose: '' }),
  )
  if (answer.outcome === 'succeeded') return { session: answer.body.session }
  if (answer.outcome !== 'unknown' && answer.outcome !== 'uncertain')
    return { reason: notMade({ resource }, null, answer).notice.text.replace(/。$/u, '') }
  const found = await notSent(() => client['query-create-session']({ tenant, createCallId }))
  return found.outcome === 'succeeded' ? { session: found.body.session } : { reason: NOT_KNOWN }
}

export const sessionOpening = (
  client: Client,
  show: (session: string, side: string | null) => void,
): SessionOpening => ({
  async open({ scope, in: where, side }) {
    const found = 'session' in where ? where : await made(client, scope, where)
    if ('reason' in found) return { kind: 'not-opened', reason: found.reason }
    show(found.session, side)
    return { kind: 'opened', session: found.session }
  },
})
