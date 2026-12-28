import type { Context } from '@deepseek-ai/cordis'
import { goalsKey } from '@omne-harness/goal-cordis-contract/cordis'
import { attachGoal, bindGoal } from '@omne-harness/goal-tools'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { BindOfficialTool } from '@omne-harness/plugin-official/cordis'
import type { GoalHost } from './host.ts'

/** The agent is the verified session of the call: the goal it reads, proposes for and tracks is that session's. */
export const bindGoalCall =
  (host: Pick<GoalHost, 'callerOf' | 'holdCall' | 'referenceOf'>): BindOfficialTool =>
  (ctx: Context, call, scope) => {
    const tenant = tenantCodec.encode(call.tenant)
    const goal = bindGoal({
      tenant: tenant.ok ? tenant.value : '',
      call: call.call,
      reference: host.referenceOf(call),
      goals: () => ctx.get(goalsKey, false),
      async context() {
        const who = await host.callerOf(ctx, call)
        if (who === undefined) return undefined
        const caller = { tenant: who.tenant, subject: call.principal }
        return { caller, session: who.session }
      },
    })
    return host.holdCall(ctx, call, attachGoal(scope, goal))
  }
