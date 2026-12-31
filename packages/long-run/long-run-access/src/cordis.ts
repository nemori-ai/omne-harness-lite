import type { Context, Plugin } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { createLongRunContribution } from './contribution.ts'
import type { LongRunEntrance, LongRunFace, LongRunFeed } from './ports.ts'

export type LongRunAccessPluginInput = Readonly<{
  longRuns: (ctx: Context) => LongRunFace | undefined
  entrance: (ctx: Context) => LongRunEntrance
  changes: (ctx: Context) => LongRunFeed | undefined
}>

export function createLongRunAccessPlugin(input: LongRunAccessPluginInput): Plugin.Object {
  return {
    name: 'long-run-access',
    inject: [accessRegistryKey],
    apply(ctx: Context) {
      const contribution = createLongRunContribution({
        longRuns: () => input.longRuns(ctx),
        entrance: input.entrance(ctx),
        changes: () => input.changes(ctx),
      })
      ctx.accessRegistry.mount(contribution)
    },
  }
}
