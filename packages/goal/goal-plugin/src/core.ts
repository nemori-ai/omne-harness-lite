import type { Context, Plugin } from '@deepseek-ai/cordis'
import { goalPersistenceParticipant } from '@omne-harness/goal-local'
import { createGoalLocalPlugin } from '@omne-harness/goal-local/cordis'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import { createGoalCards } from './cards.ts'
import type { GoalConfig } from './config.ts'
import type { GoalHost } from './host.ts'
import { releaseJudging } from './judging.ts'
import { goalPartsKey } from './parts.ts'
import {
  createGoalAuthority,
  lateCalls,
  lateClosures,
  lateDecisions,
  lateExamining,
  lateHistory,
  lateSessions,
} from './ports.ts'

/** The provider of goals, one for every tenant, over what the other sides mount. */
export const goalCore = (host: GoalHost): Plugin.Object => ({
  name: 'goal-core',
  inject: [storageKey, goalPartsKey],
  async apply(ctx: Context, { policy, agentSets }: GoalConfig) {
    const logger = ctx.logger('goal')
    const { mounted, changes } = ctx.goalParts
    const { now, timers } = host.clock(ctx)
    const participants = [goalPersistenceParticipant]
    host.elsewhere(ctx, { name: 'goal.elsewhere', participants }, tenant =>
      changes.changedTenant(tenant),
    )
    const provider = ctx.plugin(createGoalLocalPlugin(), {
      policy,
      sql: host.storage(ctx, {
        participants,
        report: (tenant, why) => logger.warn('no goal storage for tenant %s: %s', tenant, why),
      }),
      ports: {
        owns: tenant => mounted.job?.owns(tenant) ?? Promise.resolve(false),
        authority: createGoalAuthority(
          { whoAsks: (subject, tenant) => host.whoAsks(ctx, subject, tenant) },
          { agentSets },
        ),
        sessions: lateSessions(mounted),
        cards: createGoalCards(ctx, host),
        calls: lateCalls(mounted),
        history: lateHistory(mounted),
        decisions: lateDecisions(mounted),
        judging: releaseJudging((tenant, definition) => host.settingBasis(ctx, tenant, definition)),
        examining: lateExamining(mounted),
        changes,
        closures: lateClosures(mounted),
      },
      clock: { now },
      timers,
      report: error => logger.warn('goal work failed: %s', String(error)),
    })
    await provider.await()
  },
})
