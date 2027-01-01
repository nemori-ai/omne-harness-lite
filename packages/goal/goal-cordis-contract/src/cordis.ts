import { Service, type Context } from '@deepseek-ai/cordis'
import type {
  GoalChecking,
  GoalReconciling,
  GoalStanding,
  Goals,
} from '@omne-harness/goal-contract'

/** @owner packages/goal/goal-cordis-contract */
export abstract class GoalsService extends Service implements Goals {
  static readonly provide = 'goals'
  constructor(ctx: Context) {
    super(ctx, GoalsService.provide)
  }
  abstract readonly read: Goals['read']
  abstract readonly write: Goals['write']
  abstract readonly command: Goals['command']
  abstract readonly propose: Goals['propose']
  abstract readonly confirm: Goals['confirm']
  abstract readonly track: Goals['track']
  abstract readonly brief: Goals['brief']
  abstract readonly submit: Goals['submit']
  abstract readonly examines: Goals['examines']
  abstract readonly judgeOf: Goals['judgeOf']
  abstract readonly chooseJudge: Goals['chooseJudge']
}
export const goalsKey = GoalsService.provide

/** @owner packages/goal/goal-cordis-contract */
export abstract class GoalCheckingService extends Service implements GoalChecking {
  static readonly provide = 'goalChecking'
  constructor(ctx: Context) {
    super(ctx, GoalCheckingService.provide)
  }
  abstract readonly observe: GoalChecking['observe']
  abstract readonly reran: GoalChecking['reran']
  abstract readonly compacted: GoalChecking['compacted']
  abstract readonly begun: GoalChecking['begun']
}
export const goalCheckingKey = GoalCheckingService.provide

/** @owner packages/goal/goal-cordis-contract */
export abstract class GoalReconcilingService extends Service implements GoalReconciling {
  static readonly provide = 'goalReconciling'
  constructor(ctx: Context) {
    super(ctx, GoalReconcilingService.provide)
  }
  abstract readonly reconcile: GoalReconciling['reconcile']
  abstract readonly look: GoalReconciling['look']
}
export const goalReconcilingKey = GoalReconcilingService.provide

/** @owner packages/goal/goal-cordis-contract */
export abstract class GoalStandingService extends Service implements GoalStanding {
  static readonly provide = 'goalStanding'
  constructor(ctx: Context) {
    super(ctx, GoalStandingService.provide)
  }
  abstract readonly of: GoalStanding['of']
  abstract readonly standings: GoalStanding['standings']
}
export const goalStandingKey = GoalStandingService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    goals: GoalsService
    goalChecking: GoalCheckingService
    goalReconciling: GoalReconcilingService
    goalStanding: GoalStandingService
  }
}
