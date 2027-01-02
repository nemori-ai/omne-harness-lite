import type { Context, Plugin } from '@deepseek-ai/cordis'
import { createGuardian, type Guardian } from '@omne-harness/guardian'
import { GuardianService } from '@omne-harness/guardian-cordis-contract/cordis'
import { createReviewDecisions } from '@omne-harness/guardian-decisions'
import {
  createSqlReviews,
  guardianModelOf,
  guardianPersistenceParticipant,
  guardianSettings,
} from '@omne-harness/guardian-local'
import { createOrigins, createSaid, createSessionLogs } from '@omne-harness/guardian-session'
import type { ModelRuntime } from '@omne-harness/model-contract'
import type { ModelDecisionPreparation } from '@omne-harness/model-contract/provider'
import {
  modelDecisionPreparationKey,
  modelRuntimeKey,
} from '@omne-harness/model-cordis-contract/cordis'
import type { SessionId } from '@omne-harness/session-contract'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import type { GuardianConfig } from './config.ts'
import { createFacts } from './facts.ts'
import type { GuardianHost } from './host.ts'
import { sessionAt, sessionReadsOf } from './reads.ts'

class Provided extends GuardianService {
  readonly review: Guardian['review']
  constructor(ctx: Context, { review }: Guardian) {
    super(ctx)
    this.review = review
  }
}

/** Everything a review needs, put together. Model and Session are looked up at each use: while one is away, nobody looked. */
export const guardianCore = (host: GuardianHost): Plugin.Object => ({
  name: 'guardian-core',
  inject: [storageKey],
  async apply(ctx: Context, { policy, decisions }: GuardianConfig) {
    const logger = ctx.logger('guardian')
    const clock = host.clock(ctx)
    const reads = sessionReadsOf(ctx, host)
    const logs = createSessionLogs(reads, host.changedIn)
    const bound = host.storage(ctx, {
      participants: [guardianPersistenceParticipant],
      report: (tenant, why) => logger.warn('no storage of reviews for tenant %s: %s', tenant, why),
    })
    const guardian = createGuardian({
      words: createSaid(reads, logs),
      facts: createFacts({
        logs,
        originsOf: createOrigins(reads),
        async runsWhat({ at }, script, cwd) {
          const legal = sessionAt(at)
          return legal === null
            ? { scripts: [], addresses: [] }
            : host.runsWhat(ctx, legal, script, cwd)
        },
        now: () => clock.local(),
      }),
      decisions: createReviewDecisions<unknown>({
        model: () => ctx.get(modelRuntimeKey, false) as ModelRuntime<unknown> | undefined,
        preparation: () =>
          ctx.get(modelDecisionPreparationKey, false) as
            | ModelDecisionPreparation<unknown>
            | undefined,
        async principalOf(tenant, session) {
          const work = { actor: 'coordinator', tenant, session: session as SessionId } as const
          const issued = await host.workPrincipals(ctx)?.forSession(work)
          return issued === undefined || 'failure' in issued ? undefined : issued.ok
        },
        pollMs: decisions.pollMs,
        wait: ms => clock.wait(ms),
      }),
      reviews: createSqlReviews({ ...bound, storage: ctx.storage }),
      async model({ tenant }) {
        const basis = await host.settingBasis(ctx, tenant, guardianSettings).catch(() => null)
        return guardianModelOf(basis) ?? 'unavailable'
      },
      limits: policy,
      clock,
      warn: line => logger.warn(line),
    })
    ctx.effect(() => () => guardian.close(), 'guardian-close')
    await ctx.plugin(Provided, guardian).await()
  },
})
