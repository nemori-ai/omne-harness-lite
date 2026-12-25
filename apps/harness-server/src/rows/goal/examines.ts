import type { Context } from '@deepseek-ai/cordis'
import { goalsKey, type GoalsService } from '@omne-harness/goal-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { workReadsOf } from '../session-provider/work-port.ts'
import { goalHolder } from './holder.ts'

type Asker = Readonly<{ principal: unknown; tenant: TenantId }>

export type GoalSessionStanding = Readonly<{
  examining: boolean | undefined
  goalActive: boolean
  agentSetsGoal: boolean
}>

/** Whether the agent of a session may set its own goal here: what the goal row was assembled with. */
export const agentSetsGoalOf = (ctx: Context): boolean => goalHolder(ctx).agentSets

/** Whether the work of a session still goes on in it. Undefined: it cannot be told now. */
async function goesOnIn(ctx: Context, tenant: TenantId, session: string) {
  const voice = await workReadsOf(ctx).voiceOf({ tenant, session: session as SessionId })
  return voice.kind === 'acts' ? true : voice.kind === 'moved' ? false : undefined
}

/** What the goals of now mean for the next round of a session. One whose work went on in another session has no goal in progress. */
export async function goalStandingOf(
  ctx: Context,
  asker: Asker,
  session: string,
): Promise<Outcome<GoalSessionStanding, string>> {
  const goals = ctx.get(goalsKey) as GoalsService | undefined
  const tenant = tenantCodec.encode(asker.tenant)
  const agentSetsGoal = agentSetsGoalOf(ctx)
  if (goals === undefined || !tenant.ok)
    return succeed({ examining: undefined, goalActive: false, agentSetsGoal })
  const caller = { tenant: tenant.value, subject: asker.principal }
  const examines = await goals.examines(caller, { examiner: session })
  if (examines.kind !== 'done')
    return fail(`whether the session examines for a goal cannot be read: ${examines.kind}`)
  if (examines.value) return succeed({ examining: true, goalActive: false, agentSetsGoal })
  const read = await goals.read(caller, session)
  if (read.kind !== 'done')
    return fail(`whether the session has an active goal cannot be read: ${read.kind}`)
  const goalActive =
    read.value?.state.status === 'active' && (await goesOnIn(ctx, asker.tenant, session))
  if (goalActive === undefined) return fail('whether the work goes on in this session is not known')
  return succeed({ examining: false, goalActive, agentSetsGoal })
}

/** Whether a session examines for a goal that is not settled, as the goal domain answers the work of that session. Undefined: no goal services are here, so no session does either thing with a goal. */
export async function examiningOf(
  ctx: Context,
  asker: Asker,
  session: string,
): Promise<Outcome<boolean | undefined, string>> {
  const standing = await goalStandingOf(ctx, asker, session)
  return 'failure' in standing ? standing : succeed(standing.ok.examining)
}
