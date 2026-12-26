import type { Context, Plugin } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { createGoalContribution } from './contribution.ts'
import type { GoalChangeFeed, GoalEntrance, GoalFace, GoalWorkLines } from './ports.ts'

export type GoalAccessPluginInput = Readonly<{
  goals: (ctx: Context) => GoalFace | undefined
  entrance: (ctx: Context) => GoalEntrance
  lines: (ctx: Context) => GoalWorkLines | undefined
  changes: (ctx: Context) => GoalChangeFeed | undefined
}>

export function createGoalAccessPlugin(input: GoalAccessPluginInput): Plugin.Object {
  return {
    name: 'goal-access',
    inject: [accessRegistryKey],
    apply(ctx: Context) {
      const contribution = createGoalContribution({
        goals: () => input.goals(ctx),
        entrance: input.entrance(ctx),
        lines: () => input.lines(ctx),
        changes: () => input.changes(ctx),
      })
      ctx.accessRegistry.mount(contribution)
    },
  }
}
