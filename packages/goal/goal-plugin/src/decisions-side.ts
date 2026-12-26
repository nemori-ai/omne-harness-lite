import type { Context, Plugin } from '@deepseek-ai/cordis'
import { createGoalDecisions } from '@omne-harness/goal-decisions'
import {
  modelDecisionPreparationKey,
  modelRuntimeKey,
} from '@omne-harness/model-cordis-contract/cordis'
import type { ModelRuntime } from '@omne-harness/model-contract'
import type { ModelDecisionPreparation } from '@omne-harness/model-contract/provider'
import { checkedPrincipal } from './check-subject.ts'
import type { GoalConfig } from './config.ts'
import type { GoalHost } from './host.ts'
import { goalPartsKey } from './parts.ts'

/** The side of goals that knows Model: the decision calls of a judging, made as the work of the session that is judged. */
export const goalDecisionsSide = (host: GoalHost): Plugin.Object => ({
  name: 'goal-decisions',
  inject: [modelRuntimeKey, modelDecisionPreparationKey, goalPartsKey],
  apply(ctx: Context, { decisions: policy }: GoalConfig) {
    const { elapsed: now, wait } = host.clock(ctx)
    const decisions = createGoalDecisions<unknown>({
      model: () => ctx.get(modelRuntimeKey, false) as ModelRuntime<unknown> | undefined,
      preparation: () =>
        ctx.get(modelDecisionPreparationKey, false) as
          | ModelDecisionPreparation<unknown>
          | undefined,
      principalOf: checkedPrincipal,
      policy,
      now,
      wait,
    })
    ctx.goalParts.mount({ decisions })
  },
})
