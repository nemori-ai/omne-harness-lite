import { Service, type Context } from '@deepseek-ai/cordis'
import type { StateFoldedWzConfiguration } from '@omne-harness/context-compaction'

/** The parameters the deployment folds a history by, for whoever else folds one. */
export class CompactionParameters extends Service {
  static readonly provide = 'compactionParameters'
  readonly value: StateFoldedWzConfiguration
  constructor(ctx: Context, value: StateFoldedWzConfiguration) {
    super(ctx, CompactionParameters.provide)
    this.value = value
  }
}
export const compactionParametersKey = CompactionParameters.provide
export function compactionParametersOf(ctx: Context): StateFoldedWzConfiguration | undefined {
  return (ctx.get(compactionParametersKey, false) as CompactionParameters | undefined)?.value
}
