import { Service, type Context } from '@deepseek-ai/cordis'
import type { LongRunReconciling, LongRuns, LongRunTelling } from '@omne-harness/long-run-contract'

/** @owner packages/long-run/long-run-cordis-contract */
export abstract class LongRunsService extends Service implements LongRuns {
  static readonly provide = 'longRuns'
  constructor(ctx: Context) {
    super(ctx, LongRunsService.provide)
  }
  abstract readonly open: LongRuns['open']
  abstract readonly record: LongRuns['record']
  abstract readonly meet: LongRuns['meet']
  abstract readonly wait: LongRuns['wait']
  abstract readonly answered: LongRuns['answered']
  abstract readonly view: LongRuns['view']
  abstract readonly page: LongRuns['page']
  abstract readonly said: LongRuns['said']
}
export const longRunsKey = LongRunsService.provide

/** @owner packages/long-run/long-run-cordis-contract */
export abstract class LongRunTellingService extends Service implements LongRunTelling {
  static readonly provide = 'longRunTelling'
  constructor(ctx: Context) {
    super(ctx, LongRunTellingService.provide)
  }
  abstract readonly told: LongRunTelling['told']
  abstract readonly ending: LongRunTelling['ending']
  abstract readonly lines: LongRunTelling['lines']
}
export const longRunTellingKey = LongRunTellingService.provide

/** @owner packages/long-run/long-run-cordis-contract */
export abstract class LongRunReconcilingService extends Service implements LongRunReconciling {
  static readonly provide = 'longRunReconciling'
  constructor(ctx: Context) {
    super(ctx, LongRunReconcilingService.provide)
  }
  abstract readonly reconcile: LongRunReconciling['reconcile']
}
export const longRunReconcilingKey = LongRunReconcilingService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    longRuns: LongRunsService
    longRunTelling: LongRunTellingService
    longRunReconciling: LongRunReconcilingService
  }
}
