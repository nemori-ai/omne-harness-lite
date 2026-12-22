import type { Context, Plugin } from '@deepseek-ai/cordis'
import { createGoalCommandSource, GOAL_COMMAND_PROMPT } from '@omne-harness/goal-command'
import {
  commandEntrySourcesKey,
  type CommandEntrySourcesService,
} from '@omne-harness/slash-command-cordis-contract/cordis'
import { defineRow } from '../../row.ts'

/** The side of goals that knows commands: its official entrance source, which hands out `/goal` with this prompt. */
export function goalCommandRowWith(prompt: string) {
  const plugin: Plugin.Object = {
    name: 'goal-command',
    inject: [commandEntrySourcesKey],
    apply(ctx: Context) {
      const sources = ctx.get(commandEntrySourcesKey) as CommandEntrySourcesService<unknown>
      sources.contribute(createGoalCommandSource<unknown>(prompt), { official: true })
    },
  }
  return defineRow({
    row: 'goal-command',
    implementation: 'real',
    swap: 'implementation',
    manifest: { provides: [], injects: [commandEntrySourcesKey], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin,
  })
}

export const goalCommandRow = goalCommandRowWith(GOAL_COMMAND_PROMPT)
