import { Service, type Context, type Plugin } from '@deepseek-ai/cordis'
import type { ActionReviewer } from '@omne-harness/authorization'
import {
  declare,
  deployment,
  list,
  type Contract,
  type Entry,
  type Instance,
} from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'

export const ACTION_REVIEWER_POINT = 'identity.action-reviewer'

const EXAMPLE = [
  '{"point":"identity.action-reviewer","key":"","module":"reviewer.js","export":"reviewer"}',
  'reviewer.js:',
  'export function reviewer() {',
  '  return { review: async subject => ({ kind: "settled", fact: { kind: "not-reviewed", why: "paused", said: "Nobody looks at the moment." } }) }',
  '}',
].join('\n')

const contract: Contract = Object.freeze({
  tree: 'server',
  keyFrom: null,
  resolve: 'conflict',
  binding: 'run',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  scopes: Object.freeze({
    only: 'deployment',
    why: 'judges-or-records',
    note: 'What it answers lets an action through without a person; a plugin cannot put it.',
  }),
  name: ACTION_REVIEWER_POINT,
  title: '动作审查者',
  arity: 'one',
  key: 'none: the point holds one reviewer',
  gives:
    'an action that a person would have to decide: the gate, the tool, its command and effective arguments, the target and where it runs; never the reason the agent gives',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ review: 'function' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'the one who looks before a person is asked',
      fields: Object.freeze({
        review: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'subject', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'that it is still looking, with a promise of the end; or what came of it: pass, hold, to-person or not-reviewed',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, choose the permission mode auto_permission, and have an agent do what its gate asks about: the answer of the reviewer decides, and pass alone lets it through.',
  onError:
    'a reviewer that throws, answers in another shape or is there twice has not reviewed: the person is asked, and where nobody attends it is refused',
  summary:
    'The one reviewer of actions a person would have to decide, asked where the session chose auto_permission. It can only hold more back than skipping the question would.',
  example: EXAMPLE,
})

/** The registration point `identity.action-reviewer`. It holds one for the whole deployment. */
export class ActionReviewerService extends Service {
  static readonly provide = 'actionReviewer'
  private readonly tree: DynamisService
  constructor(ctx: Context) {
    super(ctx, ActionReviewerService.provide)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(contract)])
  }

  /** For as long as the caller lives. */
  put(reviewer: ActionReviewer): void {
    const { tree } = this
    const entry = (by: Instance): Entry => ({
      point: ACTION_REVIEWER_POINT,
      key: '',
      id: '',
      scope: deployment,
      rank: 0,
      digest: `reviewer@${by.fiber}#${by.generation}`,
      item: reviewer,
      lock: true,
    })
    this.ctx.effect(() => tree.put(by => [entry(by)]), 'identity.action-reviewer.put')
  }

  /** Read at every asking. Null: there is none now, or two that do not agree. */
  current(): ActionReviewer | null {
    const { tree } = this
    const listing = list<ActionReviewer>(tree.registry(), ACTION_REVIEWER_POINT, null, deployment)
    if (listing.kind !== 'read' || listing.conflicts.length > 0) return null
    const [one, ...more] = listing.items
    return one === undefined || more.length > 0 ? null : one.entry.item
  }
}
export const actionReviewerKey = ActionReviewerService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    actionReviewer: ActionReviewerService
  }
}

export const actionReviewerPlugin: Plugin.Object = {
  name: 'identity-action-reviewer',
  inject: [dynamisKey],
  apply(ctx: Context) {
    new ActionReviewerService(ctx)
  },
}
