import type { Context, Plugin } from '@deepseek-ai/cordis'
import { goalCheckingKey } from '@omne-harness/goal-cordis-contract/cordis'
import {
  createGoalCalls,
  createGoalHistory,
  createGoalSessions,
  createSessionExamining,
} from '@omne-harness/goal-session'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import type { GoalConfig } from './config.ts'
import { examinerCallsOf } from './examiner-calls.ts'
import { createExamining } from './examining.ts'
import type { GoalHost } from './host.ts'
import { examinationOf } from './judging.ts'
import { describeCall } from './observed.ts'
import { goalPartsKey } from './parts.ts'
import { afterGate, shellRunner } from './rerun.ts'
import { sessionCallsOf } from './session-calls.ts'

/** How long one command run again may take before it is stopped. */
const RERUN_TIMEOUT_MS = 600_000

/** The side of goals that knows Session: what the provider asks of the sessions of a goal, and the examining side. */
export const goalSessionSide = (host: GoalHost): Plugin.Object => ({
  name: 'goal-session',
  inject: [sessionKey, goalPartsKey],
  apply(ctx: Context, config: GoalConfig) {
    const system = host.system(ctx)
    const workPrincipals = () => host.workPrincipals(ctx)
    const { elapsed, wait } = host.clock(ctx)
    const calls = sessionCallsOf(ctx, { system, workPrincipals, host })
    const settingsOf = examinationOf(ctx, host, config)
    const examiner = async (tenant: TenantId) => {
      const text = tenantCodec.encode(tenant)
      return text.ok ? (await settingsOf(text.value))?.examiner : undefined
    }
    const ports = { system, workPrincipals, examiner, host }
    const examinerCalls = examinerCallsOf(ctx, ports, calls.reminderWith)
    const history = createGoalHistory(
      calls,
      { ofCall: describeCall, ofReminder: host.describeReminder },
      host.sinceTheLast(ctx),
    )
    const examining = createExamining({
      rerun: {
        runner: afterGate(shellRunner, host.beforeOutbound(ctx)),
        timeoutMs: RERUN_TIMEOUT_MS,
      },
      system,
      checking: () => ctx.get(goalCheckingKey, false),
      report: error => ctx.logger('goal-session').warn(error),
      sessions: createSessionExamining(
        { ...calls, ...examinerCalls },
        {
          now: elapsed,
          wait,
          limitMs: async tenant => {
            const set = await settingsOf(tenant)
            return set === null ? null : set.minutes * 60_000
          },
          history,
        },
      ),
    })
    ctx.goalParts.mount({
      sessions: createGoalSessions(calls, wait),
      calls: createGoalCalls(calls),
      history,
      examining,
    })
  },
})
