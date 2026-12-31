import { Service, type Context } from '@deepseek-ai/cordis'
import type { ActionReviews } from '@omne-harness/guardian-contract'

/** Whoever looks at an action before a person is asked. While it is away nobody looked, and nothing is let through for that.
 * @owner packages/guardian/guardian-cordis-contract */
export abstract class GuardianService extends Service implements ActionReviews {
  static readonly provide = 'guardian'
  constructor(ctx: Context) {
    super(ctx, GuardianService.provide)
  }
  abstract readonly review: ActionReviews['review']
}
export const guardianKey = GuardianService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    guardian: GuardianService
  }
}
