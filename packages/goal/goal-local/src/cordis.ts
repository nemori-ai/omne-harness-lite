import type { Context } from '@deepseek-ai/cordis'
import type {
  GoalChecking,
  GoalReconciling,
  GoalStanding,
  Goals,
} from '@omne-harness/goal-contract'
import {
  GoalCheckingService,
  GoalReconcilingService,
  GoalStandingService,
  GoalsService,
} from '@omne-harness/goal-cordis-contract/cordis'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import { createGoalLocalApplication, type GoalLocalOptions } from './application.ts'

/** What the assembly gives: everything but the storage, which is injected. */
export type GoalLocalConfiguration = Omit<GoalLocalOptions, 'sql'> &
  Readonly<{ sql: Omit<GoalLocalOptions['sql'], 'storage'> }>

class LocalGoals extends GoalsService {
  readonly read: Goals['read']
  readonly write: Goals['write']
  readonly command: Goals['command']
  readonly propose: Goals['propose']
  readonly confirm: Goals['confirm']
  readonly track: Goals['track']
  readonly brief: Goals['brief']
  readonly submit: Goals['submit']
  readonly examines: Goals['examines']
  readonly judgeOf: Goals['judgeOf']
  readonly chooseJudge: Goals['chooseJudge']
  constructor(ctx: Context, face: Goals) {
    super(ctx)
    this.read = face.read
    this.write = face.write
    this.command = face.command
    this.propose = face.propose
    this.confirm = face.confirm
    this.track = face.track
    this.brief = face.brief
    this.submit = face.submit
    this.examines = face.examines
    this.judgeOf = face.judgeOf
    this.chooseJudge = face.chooseJudge
  }
}

class LocalChecking extends GoalCheckingService {
  readonly observe: GoalChecking['observe']
  readonly reran: GoalChecking['reran']
  readonly compacted: GoalChecking['compacted']
  readonly begun: GoalChecking['begun']
  constructor(ctx: Context, face: GoalChecking) {
    super(ctx)
    this.observe = face.observe
    this.reran = face.reran
    this.compacted = face.compacted
    this.begun = face.begun
  }
}

class LocalReconciling extends GoalReconcilingService {
  readonly reconcile: GoalReconciling['reconcile']
  readonly look: GoalReconciling['look']
  constructor(ctx: Context, face: GoalReconciling) {
    super(ctx)
    this.reconcile = face.reconcile
    this.look = face.look
  }
}

class LocalStanding extends GoalStandingService {
  readonly of: GoalStanding['of']
  readonly standings: GoalStanding['standings']
  constructor(ctx: Context, face: GoalStanding) {
    super(ctx)
    this.of = face.of
    this.standings = face.standings
  }
}

export function createGoalLocalPlugin() {
  return {
    name: 'goal-local',
    inject: [storageKey],
    async apply(ctx: Context, config: GoalLocalConfiguration) {
      const application = await createGoalLocalApplication({
        ...config,
        sql: { ...config.sql, storage: ctx.storage },
      })
      try {
        const bound = [
          ctx.plugin(LocalGoals, application.goals),
          ctx.plugin(LocalChecking, application.checking),
          ctx.plugin(LocalReconciling, application.reconciling),
          ctx.plugin(LocalStanding, application.standing),
        ]
        ctx.effect(() => () => application.close(), 'goal-local-drain')
        await Promise.all(bound.map(fiber => fiber.await()))
      } catch (error) {
        try {
          await application.close()
        } catch (cleanup) {
          throw new AggregateError([error, cleanup], 'Goal binding and cleanup failed')
        }
        throw error
      }
    },
  }
}
