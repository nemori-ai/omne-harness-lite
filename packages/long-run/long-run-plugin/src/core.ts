import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { ChangeFeed } from '@omne-harness/access-cordis-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  longRunPersistenceParticipant,
  type LongRunLocalApplication,
} from '@omne-harness/long-run-local'
import { createLongRunLocalPlugin } from '@omne-harness/long-run-local/cordis'
import {
  beginningOf,
  createLineCalls,
  createLineHistory,
  createLineSessions,
} from '@omne-harness/long-run-session'
import type { ModelRuntime } from '@omne-harness/model-contract'
import type { ModelDecisionPreparation } from '@omne-harness/model-contract/provider'
import {
  modelDecisionPreparationKey,
  modelRuntimeKey,
} from '@omne-harness/model-cordis-contract/cordis'
import { notificationSendingKey } from '@omne-harness/notification-cordis-contract/cordis'
import type { SessionId } from '@omne-harness/session-contract'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import { createLongRunAuthority } from './authority.ts'
import type { LongRunConfig } from './config.ts'
import { createHoldingDecisions } from './deciding.ts'
import type { LongRunHost } from './host.ts'
import { createNotices } from './notices.ts'
import { lineReadsOf } from './reads.ts'

/** Which process looks after what the books of a tenant owe: told by the member that puts the job. */
export type Jobs = { owns(tenant: string): Promise<boolean> }

/** The provider of long runs, one for every tenant. Session and Notification are looked up at each use: while one is away, what needs it answers that it is. */
export const longRunCore = (
  host: LongRunHost,
  sharedOf: (ctx: Context) => Readonly<{ jobs: Jobs; changes: ChangeFeed }>,
): Plugin.Object => ({
  name: 'long-run-core',
  inject: [storageKey],
  async apply(ctx: Context, { policy, holding }: LongRunConfig) {
    const logger = ctx.logger('long-run')
    const { now, timers, wait } = host.clock(ctx)
    const reads = lineReadsOf(ctx, host)
    const { jobs, changes } = sharedOf(ctx)
    let application: Pick<LongRunLocalApplication, 'elsewhere'> | undefined
    const participants = [longRunPersistenceParticipant]
    host.elsewhere(ctx, { name: 'long-run.elsewhere', participants }, tenant => {
      application?.elsewhere(tenant)
      changes.changedTenant(tenant)
    })
    const decisions = createHoldingDecisions<unknown>({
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
      policy: holding,
      now: () => Date.parse(now()),
      wait,
    })
    const provider = ctx.plugin(createLongRunLocalPlugin(), {
      policy,
      sql: host.storage(ctx, {
        participants,
        report: (tenant, why) => logger.warn('no storage of books for tenant %s: %s', tenant, why),
      }),
      ports: {
        owns: tenant => jobs.owns(tenant),
        authority: createLongRunAuthority((subject, tenant) => host.whoAsks(ctx, subject, tenant)),
        sessions: createLineSessions(reads, wait),
        history: createLineHistory(reads, host.changedIn),
        calls: createLineCalls(reads, {
          async stop(tenant, session, reference) {
            const legal = tenantCodec.parse(tenant)
            return legal.ok
              ? host.stopCall(ctx, { tenant: legal.value, session, reference })
              : 'closed'
          },
        }),
        handoffs: {
          async lift(tenant, session, allowed) {
            const legal = tenantCodec.parse(tenant)
            if (!legal.ok) return 'refused'
            return host.lift(ctx, { tenant: legal.value, session, allowed }).catch(() => 'unknown')
          },
        },
        notices: createNotices(
          host.tell,
          () => ctx.get(notificationSendingKey, false),
          (tenant, session) => host.conversationOf(ctx, tenant, session),
        ),
        beginning: beginningOf,
        holding: {
          line: holding.line,
          async ask(caller, input) {
            const answers = await decisions
              .ask({ caller, model: holding.model, ...input })
              .catch((error: unknown) => {
                logger.warn('holding an ask against what was said failed: %s', String(error))
                return null
              })
            logger.info(
              'held %d asks: %s',
              Object.keys(input.request.questions).length,
              answers === null ? 'no answer' : 'answered',
            )
            return answers
          },
        },
        changes,
      },
      clock: { now },
      timers,
      report: (error: unknown) => logger.warn('long-run work failed: %s', String(error)),
      mounted: (made: Pick<LongRunLocalApplication, 'elsewhere'>) => {
        application = made
      },
    })
    await provider.await()
  },
})
