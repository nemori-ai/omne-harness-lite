import type { Context } from '@deepseek-ai/cordis'
import type { AccessIdentity } from '@omne-harness/access-cordis-contract'
import type { GoalEntrance } from '@omne-harness/goal-access'
import { createGoalAccessPlugin } from '@omne-harness/goal-access/cordis'
import { goalsKey } from '@omne-harness/goal-cordis-contract/cordis'
import { accountCodec, tenantCodec } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import type { GoalHost } from './host.ts'

/** The person at the panel is a member acting for their own tenant: the goals' authority verifies that principal itself, and the history names the tenant's account. */
export function goalEntrance(actForMember: AccessIdentity['actFor']): GoalEntrance {
  return {
    async admit(login, tenant) {
      const text = tenantCodec.encode(tenant)
      const account = accountCodec.encode(tenant.account)
      if (!text.ok || !account.ok) return { kind: 'basis-unavailable' }
      const issued = await actForMember(login, text.value)
      if (issued.outcome === 'denied') return { kind: 'denied' }
      if (issued.outcome !== 'issued') return { kind: 'basis-unavailable' }
      return { kind: 'admitted', subject: issued.principal, by: account.value }
    },
  }
}

/** The protocol of goals, mounted at the entry of the server as an effect of the caller. */
export function mountGoalAccess(ctx: Context, host: GoalHost): void {
  const { apply } = createGoalAccessPlugin({
    goals: at => at.get(goalsKey, false),
    entrance: at => goalEntrance(host.actForMember(at)),
    lines: at => ({
      async lineOf(text, session) {
        const tenant = tenantCodec.parse(text)
        if (!tenant.ok) return session
        const asked = { tenant: tenant.value, session: session as SessionId }
        const found = await host.work(at, host.system(at)).lineOf(asked)
        if (found.kind === 'unavailable') return null
        return found.kind === 'line' ? found.line : session
      },
    }),
    changes: at => at.goalParts.changes,
  })
  apply?.(ctx, undefined)
}
