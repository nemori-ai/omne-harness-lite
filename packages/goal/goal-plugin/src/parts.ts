import { Service, type Context } from '@deepseek-ai/cordis'
import type {
  GoalCalls,
  GoalClosures,
  GoalDecisions,
  GoalExamining,
  GoalHistory,
  GoalLines,
  GoalSessions,
} from '@omne-harness/goal'
import type { TenantJob } from './host.ts'
import { createGoalChangePublisher, type GoalChangePublisher } from './changes.ts'

/** What the sides of goals give the provider: read at each call, absent while a side is not up. */
export type Mounted = {
  job: TenantJob | null
  lines: GoalLines | null
  sessions: GoalSessions | null
  calls: GoalCalls | null
  history: GoalHistory | null
  decisions: GoalDecisions | null
  examining: GoalExamining | null
  /** Whoever tells people that a goal settled. */
  closures?: GoalClosures | null
}

/** Where the plugins inside goals meet. Nothing outside the plugin reads it.
 * @owner packages/goal/goal-plugin */
export class GoalPartsService extends Service {
  static readonly provide = 'goalParts'
  readonly mounted: Mounted = {
    job: null,
    lines: null,
    sessions: null,
    calls: null,
    history: null,
    decisions: null,
    examining: null,
    closures: null,
  }
  readonly changes: GoalChangePublisher = createGoalChangePublisher()

  constructor(ctx: Context) {
    super(ctx, GoalPartsService.provide)
    ctx.effect(() => () => this.changes.close(), 'goal-parts.changes')
  }

  /** Mounts a side as an effect of the caller: what it mounted goes with it, unless another has taken its place. */
  mount(side: Partial<Mounted>): void {
    const { mounted } = this
    this.ctx.effect(() => {
      Object.assign(mounted, side)
      return () => {
        for (const [name, given] of Object.entries(side))
          if (Reflect.get(mounted, name) === given) Reflect.set(mounted, name, null)
      }
    }, 'goal-parts.mount')
  }
}
export const goalPartsKey = GoalPartsService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    goalParts: GoalPartsService
  }
}
