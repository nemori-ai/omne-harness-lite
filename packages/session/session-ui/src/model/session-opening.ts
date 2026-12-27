import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { TENANT_UNREAD } from './notices.ts'
import { notSent } from './session-driver.ts'
import { notMade } from './session-start.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'create-session' | 'query-create-session'>

type Made =
  | Readonly<{ kind: 'made'; session: string }>
  | Readonly<{ kind: 'not-made'; reason: string }>

export type SessionOpening = Readonly<{
  /** A new session that works in an instance. Nobody is taken to it. The same `operation` never makes a second one. */
  make: (
    given: Readonly<{ scope: string; workspace: string; instance: string; operation: string }>,
  ) => Promise<Made>
  /** Takes the person to a session, with a tab beside it if one is named. */
  show: (session: string, side: string | null) => void
}>

const NOT_KNOWN = '不知道会话建好没有，稍后再试'

export const sessionOpening = (client: Client, show: SessionOpening['show']): SessionOpening => ({
  show,
  async make({ scope, workspace, instance, operation: createCallId }) {
    const tenant = readTenantText(scope)
    if (tenant === undefined) return { kind: 'not-made', reason: TENANT_UNREAD }
    const resource = { kind: 'workspace', workspace, instance } as const
    const answer = await notSent(() =>
      client['create-session']({ createCallId, resource, purpose: '' }),
    )
    if (answer.outcome === 'succeeded') return { kind: 'made', session: answer.body.session }
    if (answer.outcome !== 'unknown' && answer.outcome !== 'uncertain')
      return {
        kind: 'not-made',
        reason: notMade({ resource }, null, answer).notice.text.replace(/。$/u, ''),
      }
    const found = await notSent(() => client['query-create-session']({ tenant, createCallId }))
    return found.outcome === 'succeeded'
      ? { kind: 'made', session: found.body.session }
      : { kind: 'not-made', reason: NOT_KNOWN }
  },
})
